import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { toUserResponse } from '@/features/users/utils/index.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountBlocksRepository } from './account-blocks.repository.js';
import type {
  CreateAccountBlockDto,
  GetAccountBlocksQueryDto,
} from './dto/index.js';
import type {
  AccountBlockResponse,
  AccountBlocksListResponse,
  UnblockedAccountResponse,
} from './interfaces/index.js';
import { getAccountBlockScope } from './utils/index.js';

@Injectable()
export class AccountBlocksService {
  constructor(
    private readonly accountBlocksRepository: AccountBlocksRepository,
  ) {}

  async create(
    dto: CreateAccountBlockDto,
    actorId: string,
  ): Promise<AccountBlockResponse> {
    const result = await this.accountBlocksRepository.create(
      dto.userId.toLowerCase(),
      actorId.toLowerCase(),
    );
    if (result === 'forbidden') {
      throw new ForbiddenException('Недостаточно прав для управления доступом');
    }
    if (result === 'not-found') {
      throw new NotFoundException('Пользователь не найден');
    }
    return result;
  }

  async getAccountBlocks(
    { search, userId, page, limit }: GetAccountBlocksQueryDto,
    actor: JwtPayload,
  ): Promise<AccountBlocksListResponse> {
    const scope = getAccountBlockScope(actor.roles);
    if (scope !== 'all' && scope.length === 0) {
      throw new ForbiddenException('Недостаточно прав для управления доступом');
    }

    const { rows, total } = await this.accountBlocksRepository.findOpenBlocks(
      { search, userId, page, limit },
      actor.sub,
      scope,
    );
    return {
      items: rows.map(({ user, roles, ...block }) => ({
        ...block,
        user: toUserResponse(user, roles),
      })),
      total,
      page,
      limit,
    };
  }

  async unblock(
    id: string,
    actorId: string,
  ): Promise<UnblockedAccountResponse> {
    const result = await this.accountBlocksRepository.unblock(
      id,
      actorId.toLowerCase(),
    );
    if (result === 'forbidden') {
      throw new ForbiddenException('Недостаточно прав для управления доступом');
    }
    if (result === 'not-found') {
      throw new NotFoundException('Блокировка не найдена');
    }
    if (result === 'already-unblocked') {
      throw new ConflictException('Блокировка уже снята');
    }
    return result;
  }
}
