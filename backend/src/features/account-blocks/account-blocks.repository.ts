import {
  lockUserSessions,
  revokeUserSessions,
} from '@/features/sessions/utils/index.js';
import {
  activeRoleCondition,
  activeUserCondition,
  getUserSearchExpressions,
  loginAllowedCondition,
  orderedUserRoles,
  schoolToday,
  userNameOrder,
  userProfileFields,
  userRoleFields,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  account_blocks,
  users,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { GetAccountBlocksQueryDto } from './dto/index.js';
import { getAccountBlockScope } from './utils/index.js';

@Injectable()
export class AccountBlocksRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async create(userId: string, actorId: string) {
    return this.db.transaction(
      async (tx) => {
        const refusal = await this.lockAccountsForChange(
          tx,
          userId,
          actorId,
          'block',
        );
        if (refusal !== undefined) {
          return refusal;
        }

        const [block] = await tx
          .insert(account_blocks)
          .values({
            user_id: userId,
            blocked_by: actorId,
            blocked_at: sql`statement_timestamp()`,
          })
          .returning(this.getBlockFields());

        await tx.execute(lockUserSessions(userId));
        await tx.execute(revokeUserSessions(userId));
        return block;
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findOpenBlocks(
    { search, userId, page, limit }: GetAccountBlocksQueryDto,
    actorId: string,
    scope: 'all' | Role[],
  ) {
    const { matches, rank } = getUserSearchExpressions(search);
    const offset = (page - 1) * limit;

    return this.db.transaction(
      async (tx) => {
        const today = schoolToday(sql`transaction_timestamp()`);
        const roleOwner = eq(users_roles.user_id, users.id);
        const targetRole = and(roleOwner, this.getTargetRoleCondition(today));
        const targetRoles = tx
          .select({ role: users_roles.role })
          .from(users_roles)
          .where(targetRole);
        const filters = and(
          isNull(account_blocks.unblocked_at),
          isNull(users.deleted_at),
          ne(users.id, actorId),
          userId === undefined ? undefined : eq(users.id, userId),
          matches,
          scope === 'all'
            ? undefined
            : and(
                exists(targetRoles),
                notExists(
                  tx
                    .select({ role: users_roles.role })
                    .from(users_roles)
                    .where(
                      and(targetRole, notInArray(users_roles.role, scope)),
                    ),
                ),
              ),
        );

        const [summary] = await tx
          .select({ total: count() })
          .from(account_blocks)
          .innerJoin(users, eq(users.id, account_blocks.user_id))
          .where(filters);
        const { total } = summary;
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            id: account_blocks.id,
            blockedBy: account_blocks.blocked_by,
            blockedAt: account_blocks.blocked_at,
            user: userProfileFields,
            roles: orderedUserRoles,
          })
          .from(account_blocks)
          .innerJoin(users, eq(users.id, account_blocks.user_id))
          .leftJoin(users_roles, and(roleOwner, activeRoleCondition(today)))
          .where(filters)
          .groupBy(account_blocks.id, users.id)
          .orderBy(...(rank ? [rank] : []), ...userNameOrder)
          .limit(limit)
          .offset(offset);

        return { rows, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async unblock(id: string, actorId: string) {
    return this.db.transaction(
      async (tx) => {
        const [origin] = await tx
          .select({ userId: account_blocks.user_id })
          .from(account_blocks)
          .where(eq(account_blocks.id, id));
        if (origin === undefined) {
          return 'not-found' as const;
        }

        const refusal = await this.lockAccountsForChange(
          tx,
          origin.userId,
          actorId,
          'unblock',
        );
        if (refusal !== undefined) {
          return refusal;
        }

        const [block] = await tx
          .update(account_blocks)
          .set({
            unblocked_by: actorId,
            unblocked_at: sql`statement_timestamp()`,
          })
          .where(
            and(
              eq(account_blocks.id, id),
              eq(account_blocks.user_id, origin.userId),
              isNull(account_blocks.unblocked_at),
            ),
          )
          .returning({
            ...this.getBlockFields(),
            unblockedBy: account_blocks.unblocked_by,
            unblockedAt: account_blocks.unblocked_at,
          });
        if (block === undefined) {
          const [current] = await tx
            .select({ id: account_blocks.id })
            .from(account_blocks)
            .where(
              and(
                eq(account_blocks.id, id),
                eq(account_blocks.user_id, origin.userId),
              ),
            );
          return current === undefined
            ? ('not-found' as const)
            : ('already-unblocked' as const);
        }
        const { unblockedBy, unblockedAt } = block;
        if (unblockedBy === null || unblockedAt === null) {
          throw new Error('В снятой блокировке нет автора или времени');
        }
        return { ...block, unblockedBy, unblockedAt };
      },
      { isolationLevel: 'read committed' },
    );
  }

  private getBlockFields() {
    return {
      id: account_blocks.id,
      userId: account_blocks.user_id,
      blockedBy: account_blocks.blocked_by,
      blockedAt: account_blocks.blocked_at,
    };
  }

  private getTargetRoleCondition(today = schoolToday()) {
    // Даты могут быть только у завуча. Учитываем и ещё не начавшиеся назначения.
    return or(isNull(users_roles.end_date), gte(users_roles.end_date, today));
  }

  private async lockAccountsForChange(
    tx: Transaction,
    userId: string,
    actorId: string,
    action: 'block' | 'unblock',
  ) {
    if (actorId === userId) {
      return 'forbidden' as const;
    }

    const accounts = await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, [actorId, userId]))
      .orderBy(users.id)
      .for('update');
    const accountIds = accounts.map(({ id }) => id);
    if (!accountIds.includes(actorId)) {
      return 'forbidden' as const;
    }

    await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(inArray(users_roles.user_id, accountIds))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');

    // Новый снимок видит блокировку, зафиксированную во время ожидания.
    const today = schoolToday();
    const rows = await tx
      .select({ id: users.id, role: users_roles.role })
      .from(users)
      .leftJoin(
        users_roles,
        and(
          eq(users_roles.user_id, users.id),
          or(
            and(eq(users.id, actorId), activeRoleCondition(today)),
            and(eq(users.id, userId), this.getTargetRoleCondition(today)),
          ),
        ),
      )
      .where(
        and(
          inArray(users.id, accountIds),
          or(
            and(eq(users.id, actorId), loginAllowedCondition()),
            and(
              eq(users.id, userId),
              action === 'block'
                ? activeUserCondition()
                : isNull(users.deleted_at),
            ),
          ),
        ),
      );

    const actorRoles = rows.flatMap(({ id, role }) =>
      id === actorId && role !== null ? [role] : [],
    );
    const scope = getAccountBlockScope(actorRoles);
    if (scope !== 'all' && scope.length === 0) {
      return 'forbidden' as const;
    }

    const target = rows.filter(({ id }) => id === userId);
    const targetRoles = target.flatMap(({ role }) =>
      role === null ? [] : [role],
    );
    if (
      target.length === 0 ||
      (action === 'block' && targetRoles.length === 0)
    ) {
      return 'not-found' as const;
    }
    if (
      scope !== 'all' &&
      (targetRoles.length === 0 ||
        targetRoles.some((role) => !scope.includes(role)))
    ) {
      return 'forbidden' as const;
    }
  }
}
