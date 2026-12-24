import { hashToken } from '@/common/security/index.js';
import type { AdultUserResponse } from '@/features/users/interfaces/index.js';
import {
  prepareNewAdult,
  toUserNameResponse,
} from '@/features/users/utils/index.js';
import { rolesEnum, type Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdministratorsRepository,
  type TransferDecision,
} from './administrators.repository.js';
import type {
  CreateAdminChangeDto,
  GetAdminTransfersQueryDto,
  PreviewAdminChangeDto,
} from './dto/index.js';
import type {
  AdminChangePreviewResponse,
  AdminChangeResponse,
  AdminTransfersResponse,
} from './interfaces/index.js';

type ChangeRequest = ReturnType<AdministratorsService['prepareRequest']>;
type ChangeSnapshot = Awaited<
  ReturnType<AdministratorsRepository['findChangePreview']>
>;
type Participant = ChangeSnapshot['sender'];

@Injectable()
export class AdministratorsService {
  constructor(
    private readonly administratorsRepository: AdministratorsRepository,
  ) {}

  async preview(
    dto: PreviewAdminChangeDto,
    actorId: string,
  ): Promise<AdminChangePreviewResponse> {
    const request = this.prepareRequest(dto, actorId);
    const snapshot =
      await this.administratorsRepository.findChangePreview(request);
    const participants = this.getPreviewParticipants(request, snapshot);
    return {
      action: request.action,
      ...participants,
      previewToken: this.getPreviewToken(request, snapshot),
    };
  }

  async create(
    dto: CreateAdminChangeDto,
    actorId: string,
  ): Promise<AdminChangeResponse> {
    const request = this.prepareRequest(dto, actorId);
    const preparedUser = await prepareNewAdult(request.newUser, dto.password);

    return this.administratorsRepository.createChange(
      request,
      preparedUser,
      (snapshot) => {
        this.getPreviewParticipants(request, snapshot);
        if (dto.previewToken !== this.getPreviewToken(request, snapshot)) {
          throw new ConflictException('Предварительный просмотр устарел');
        }
      },
    );
  }

  async getTransfers(
    dto: GetAdminTransfersQueryDto,
    userId: string,
  ): Promise<AdminTransfersResponse> {
    const { rows, participants, total } =
      await this.administratorsRepository.findOpenTransfers(
        userId.toLowerCase(),
        dto,
      );
    const profiles = new Map(
      participants.map(({ profile, roles }) => [
        profile.id,
        this.toParticipant(profile, roles),
      ]),
    );

    const items = rows.map(({ id, createdAt, senderId, recipientId }) => {
      const sender = profiles.get(senderId);
      const recipient = profiles.get(recipientId);
      if (sender === undefined || recipient === undefined) {
        throw new Error('В передаче полномочий отсутствует участник');
      }
      return {
        id,
        createdAt,
        sender: {
          ...sender,
          roles: this.getProjectedRoles(sender.roles, false),
        },
        recipient: {
          ...recipient,
          roles: this.getProjectedRoles(recipient.roles, true),
        },
      };
    });
    return { items, total, page: dto.page, limit: dto.limit };
  }

  async decideTransfer(
    id: string,
    userId: string,
    decision: TransferDecision,
  ): Promise<AdminChangeResponse> {
    const actorId = userId.toLowerCase();
    const result = await this.administratorsRepository.decideTransfer(
      id,
      decision,
      (transfer, { sender, recipient }) => {
        if (decision === 'cancel') {
          if (transfer.senderId !== actorId || !this.isActiveAdmin(sender)) {
            throw new ForbiddenException(
              'Недостаточно прав для управления администраторами',
            );
          }
        } else if (
          transfer.recipientId !== actorId ||
          !recipient?.loginAllowed ||
          !recipient.roles.some(({ active }) => active)
        ) {
          throw new ForbiddenException(
            'Недостаточно прав для управления администраторами',
          );
        }

        if (transfer.acceptedAt !== null || transfer.cancelledAt !== null) {
          throw new ConflictException('Передача полномочий уже завершена');
        }
        if (decision === 'accept') {
          if (!this.isActiveAdmin(sender)) {
            throw new ConflictException(
              'Отправитель больше не может передать полномочия',
            );
          }
          this.getRecipient(recipient);
        }
      },
    );
    if (result === undefined) {
      throw new NotFoundException('Передача полномочий не найдена');
    }
    return result;
  }

  private prepareRequest(dto: PreviewAdminChangeDto, actorId: string) {
    const senderId = actorId.toLowerCase();
    const recipientId = dto.userId?.toLowerCase();
    const { action, newUser } = dto;
    if ((recipientId === undefined) === (newUser === undefined)) {
      throw new BadRequestException(
        'Укажите одного получателя: существующего или нового пользователя',
      );
    }
    if (action === 'transfer' && newUser !== undefined) {
      throw new BadRequestException(
        'Передать полномочия можно только существующему пользователю',
      );
    }
    if (senderId === recipientId) {
      throw new ForbiddenException(
        'Недостаточно прав для управления администраторами',
      );
    }
    return {
      action,
      senderId,
      recipientId,
      newUser: newUser && {
        email: newUser.email,
        name: newUser.name,
        lastName: newUser.lastName,
        middleName: newUser.middleName ?? null,
      },
    };
  }

  private getPreviewParticipants(
    request: ChangeRequest,
    snapshot: ChangeSnapshot,
  ) {
    if (!this.isActiveAdmin(snapshot.sender)) {
      throw new ForbiddenException(
        'Недостаточно прав для управления администраторами',
      );
    }

    const { sender } = snapshot;
    const { action, newUser } = request;
    const senderRoles = this.getActiveRoles(sender);
    let recipient: AdultUserResponse<string | null>;
    if (newUser !== undefined) {
      if (snapshot.emailTaken) {
        throw new ConflictException(
          'Пользователь с таким email уже существует',
        );
      }
      recipient = { ...newUser, id: null, roles: ['admin'] };
    } else {
      const account = this.getRecipient(snapshot.recipient);
      const roles = this.getActiveRoles(account);
      if (action === 'add' && roles.includes('admin')) {
        throw new ConflictException(
          'У пользователя уже есть роль администратора',
        );
      }
      recipient = this.toParticipant(
        account.profile,
        this.getProjectedRoles(roles, true),
      );
    }

    if (action === 'transfer' && snapshot.history.outgoingPending > 0) {
      throw new ConflictException('Уже есть ожидающая передача полномочий');
    }
    return {
      sender: this.toParticipant(
        sender.profile,
        action === 'transfer'
          ? this.getProjectedRoles(senderRoles, false)
          : senderRoles,
      ),
      recipient,
    };
  }

  private isActiveAdmin(
    account: Participant,
  ): account is NonNullable<Participant> {
    return (
      account?.loginAllowed === true &&
      account.roles.some(({ active, role }) => active && role === 'admin')
    );
  }

  private getRecipient(account: Participant) {
    if (account === undefined || !account.roles.some(({ active }) => active)) {
      throw new NotFoundException('Пользователь не найден');
    }
    if (
      account.profile.email === null ||
      account.roles.some(({ role }) => role === 'student')
    ) {
      throw new BadRequestException(
        'Администратором может быть только взрослый',
      );
    }
    if (!account.loginAllowed) {
      throw new ConflictException('Вход получателя заблокирован');
    }
    return account;
  }

  private getActiveRoles(account: NonNullable<Participant>) {
    return account.roles.filter(({ active }) => active).map(({ role }) => role);
  }

  private getProjectedRoles(roles: Role[], admin: boolean) {
    return rolesEnum.enumValues.filter((role) =>
      role === 'admin' ? admin : roles.includes(role),
    );
  }

  private toParticipant(
    profile: NonNullable<Participant>['profile'],
    roles: Role[],
  ) {
    if (profile.email === null) {
      throw new Error('У участника изменения полномочий отсутствует email');
    }
    return { ...toUserNameResponse(profile), email: profile.email, roles };
  }

  private getPreviewToken(request: ChangeRequest, snapshot: ChangeSnapshot) {
    return hashToken(JSON.stringify({ request, snapshot }));
  }
}
