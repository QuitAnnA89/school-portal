import { hashToken } from '@/common/security/index.js';
import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
import { rolesEnum, type Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateDeputyDto,
  GetDeputiesQueryDto,
  PreviewDeputyDto,
} from './dto/index.js';
import type {
  DeputiesListResponse,
  DeputyListItemResponse,
  DeputyPreviewResponse,
  DeputyResponse,
} from './interfaces/index.js';
import { UsersRepository } from './users.repository.js';
import {
  DEPUTY_APPOINTMENT_ROLES,
  prepareUserData,
  toUserNameResponse,
} from './utils/index.js';

type DeputySnapshot = Awaited<
  ReturnType<UsersRepository['findDeputyAppointmentPreview']>
>;
type DeputyRequest = ReturnType<DeputiesService['prepareRequest']>;

@Injectable()
export class DeputiesService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getDeputies({
    search,
    page,
    limit,
  }: GetDeputiesQueryDto): Promise<DeputiesListResponse> {
    const { rows, total } = await this.usersRepository.findDeputies(
      search,
      page,
      limit,
    );
    return {
      items: rows.map((row) => {
        const status = this.getStatus(row);
        return {
          user: {
            ...toUserNameResponse(row),
            email: row.email,
            roles: row.roles,
          },
          status,
          startDate: status === 'former' ? null : row.startDate,
          endDate: status === 'former' ? null : row.endDate,
        };
      }),
      total,
      page,
      limit,
    };
  }

  async preview(
    dto: PreviewDeputyDto,
    actorId: string,
  ): Promise<DeputyPreviewResponse> {
    const request = this.prepareRequest(dto, actorId);
    const snapshot =
      await this.usersRepository.findDeputyAppointmentPreview(request);
    const response = this.buildResponse(request, snapshot);
    if (
      request.newUser &&
      (await this.usersRepository.findUserByEmail(request.newUser.email))
    ) {
      throw new ConflictException('Пользователь с таким email уже существует');
    }
    return {
      ...response,
      previewToken: this.getPreviewToken(request, snapshot),
    };
  }

  async create(dto: CreateDeputyDto, actorId: string): Promise<DeputyResponse> {
    const request = this.prepareRequest(dto, actorId);
    if (request.newUser === undefined && dto.password !== undefined) {
      throw new BadRequestException(
        'Пароль можно указать только для нового пользователя',
      );
    }
    if (request.newUser !== undefined && dto.password === undefined) {
      throw new BadRequestException('Укажите пароль нового пользователя');
    }
    const newUser =
      request.newUser && dto.password !== undefined
        ? {
            ...(await prepareUserData(request.newUser, dto.password)),
            email: request.newUser.email,
          }
        : undefined;
    const { userId, confirmation } =
      await this.usersRepository.createDeputyAppointment(
        request,
        newUser,
        (snapshot) => {
          const response = this.buildResponse(request, snapshot);
          if (dto.previewToken !== this.getPreviewToken(request, snapshot)) {
            throw new ConflictException('Предварительный просмотр устарел');
          }
          return response;
        },
      );

    return {
      ...confirmation,
      successor: { ...confirmation.successor, id: userId },
    };
  }

  private prepareRequest(dto: PreviewDeputyDto, actor: string) {
    const actorId = actor.toLowerCase();
    const userId = dto.userId?.toLowerCase();
    const previousUserId = dto.previousUserId?.toLowerCase();
    const { newUser, startDate = null, endDate = null } = dto;
    if ((userId === undefined) === (newUser === undefined)) {
      throw new BadRequestException(
        'Укажите одного преемника: существующего или нового пользователя',
      );
    }
    if (userId === actorId) {
      throw new ForbiddenException('Нельзя назначить завучем себя');
    }
    if (userId !== undefined && userId === previousUserId) {
      throw new BadRequestException(
        'Прежний завуч и преемник должны быть разными пользователями',
      );
    }
    if ((startDate === null) !== (endDate === null)) {
      throw new BadRequestException('Укажите обе даты временного назначения');
    }
    if (startDate !== null && endDate !== null) {
      if (previousUserId !== undefined) {
        throw new BadRequestException(
          'При временном назначении прежний завуч сохраняет свою роль',
        );
      }
      if (
        !parseCalendarDate(startDate) ||
        !parseCalendarDate(endDate) ||
        startDate > endDate
      ) {
        throw new BadRequestException('Срок назначения завуча указан неверно');
      }
    }

    return {
      actorId,
      userId,
      previousUserId,
      startDate,
      endDate,
      newUser: newUser && {
        email: newUser.email,
        name: newUser.name,
        lastName: newUser.lastName,
        middleName: newUser.middleName ?? null,
      },
    };
  }

  private buildResponse(request: DeputyRequest, snapshot: DeputySnapshot) {
    const { today, actor } = snapshot;
    if (
      today === undefined ||
      !DEPUTY_APPOINTMENT_ROLES.some((allowed) =>
        actor?.roles.some(({ role, active }) => active && role === allowed),
      )
    ) {
      throw new ForbiddenException(
        'Назначать завуча может директор или администратор',
      );
    }
    const { startDate, endDate } = request;
    if (startDate !== null && startDate < today) {
      throw new BadRequestException(
        'Дата начала назначения не может быть раньше сегодняшнего дня',
      );
    }

    const previous =
      request.previousUserId === undefined
        ? null
        : this.getAdultAccount(snapshot.previous, 'previous');
    if (
      previous &&
      !previous.roles.some(
        ({ role, startDate }) => role === 'deputy' && startDate === null,
      )
    ) {
      throw new ConflictException(
        'У прежнего завуча нет постоянного назначения',
      );
    }

    const successor = request.newUser
      ? { ...request.newUser, id: null, roles: ['deputy'] satisfies Role[] }
      : this.getSuccessor(snapshot.successor, today);
    return {
      previous: previous && {
        ...toUserNameResponse(previous.profile),
        email: previous.email,
        roles: previous.roles
          .filter(({ role, active }) => active && role !== 'deputy')
          .map(({ role }) => role),
      },
      successor,
      startDate,
      endDate,
    };
  }

  private getAdultAccount(
    account: DeputySnapshot['successor'],
    participant: 'previous' | 'successor',
  ) {
    if (account === undefined) {
      if (participant === 'previous') {
        throw new NotFoundException('Прежний завуч не найден');
      }
      throw new NotFoundException('Пользователь не найден');
    }
    const { email, login } = account.profile;
    if (
      email === null ||
      login !== null ||
      account.roles.some(({ role }) => role === 'student')
    ) {
      throw new BadRequestException('Завучем можно назначить только взрослого');
    }
    return { ...account, email };
  }

  private getSuccessor(account: DeputySnapshot['successor'], today: string) {
    const { profile, email, roles, historyCount } = this.getAdultAccount(
      account,
      'successor',
    );
    if (roles.length === 0 && historyCount === 0) {
      throw new NotFoundException('Пользователь не найден');
    }
    if (
      roles.some(
        ({ role, endDate }) =>
          role === 'deputy' && (endDate === null || endDate >= today),
      )
    ) {
      throw new ConflictException(
        'У пользователя уже есть действующее или запланированное назначение завучем',
      );
    }
    return {
      ...toUserNameResponse(profile),
      email,
      roles: rolesEnum.enumValues.filter(
        (role) =>
          role === 'deputy' ||
          roles.some((entry) => entry.active && entry.role === role),
      ),
    };
  }

  private getStatus({
    roles,
    startDate,
    endDate,
    today,
  }: {
    roles: Role[];
    startDate: string | null;
    endDate: string | null;
    today: string;
  }): DeputyListItemResponse['status'] {
    if (startDate === null || endDate === null) {
      return roles.includes('deputy') ? 'permanent' : 'former';
    }
    if (startDate > today) {
      return 'scheduled';
    }
    return endDate < today ? 'former' : 'temporary';
  }

  private getPreviewToken(
    request: DeputyRequest,
    { actor, previous, successor }: DeputySnapshot,
  ) {
    return hashToken(JSON.stringify({ request, actor, previous, successor }));
  }
}
