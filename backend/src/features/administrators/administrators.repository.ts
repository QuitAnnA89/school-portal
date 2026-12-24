import {
  lockUserSessions,
  revokeUserSessions,
} from '@/features/sessions/utils/index.js';
import {
  activeRoleCondition,
  loginAllowedCondition,
  orderedUserRoles,
  schoolToday,
  userProfileFields,
  userRoleFields,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  admin_changes,
  users,
  users_roles,
  type AdminChangeAction,
  type NewUser,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { GetAdminTransfersQueryDto } from './dto/index.js';

type ParticipantIds = { senderId: string; recipientId?: string };
type AdminChangeSelection = ParticipantIds & { newUser?: { email: string } };
export type TransferDecision = 'accept' | 'cancel';
type ChangeSnapshot = Awaited<
  ReturnType<AdministratorsRepository['findChangePreview']>
>;
type Participants = Awaited<
  ReturnType<AdministratorsRepository['findParticipants']>
>;
type Transfer = NonNullable<
  Awaited<ReturnType<AdministratorsRepository['lockTransfer']>>
>;

@Injectable()
export class AdministratorsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findChangePreview(selection: AdminChangeSelection) {
    return this.db.transaction((tx) => this.findChangeSnapshot(tx, selection), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  async createChange(
    selection: AdminChangeSelection & { action: AdminChangeAction },
    newUser: NewUser | undefined,
    confirm: (snapshot: ChangeSnapshot) => void,
  ) {
    return this.db.transaction(
      async (tx) => {
        await this.lockParticipants(tx, selection);
        const snapshot = await this.findChangeSnapshot(tx, selection);
        confirm(snapshot);

        const { senderId, action } = selection;
        let { recipientId } = selection;
        if (newUser !== undefined) {
          const [recipient] = await tx
            .insert(users)
            .values(newUser)
            .returning({ id: users.id });
          recipientId = recipient.id;
        }
        if (recipientId === undefined) {
          throw new Error('В изменении полномочий отсутствует получатель');
        }
        if (action === 'add') {
          await tx
            .insert(users_roles)
            .values({ user_id: recipientId, role: 'admin' });
        }

        const [change] = await tx
          .insert(admin_changes)
          .values({
            action,
            sender_id: senderId,
            recipient_id: recipientId,
            created_at: sql`statement_timestamp()`,
            accepted_at: action === 'add' ? sql`statement_timestamp()` : null,
          })
          .returning(this.getChangeFields());
        return change;
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findOpenTransfers(
    userId: string,
    { page, limit }: GetAdminTransfersQueryDto,
  ) {
    return this.db.transaction(
      async (tx) => {
        const offset = (page - 1) * limit;
        const filters = and(
          this.openTransferCondition(),
          or(
            eq(admin_changes.sender_id, userId),
            eq(admin_changes.recipient_id, userId),
          ),
        );

        const [{ total }] = await tx
          .select({ total: count() })
          .from(admin_changes)
          .where(filters);
        if (offset >= total) {
          return { rows: [], participants: [], total };
        }

        const rows = await tx
          .select({
            id: admin_changes.id,
            createdAt: admin_changes.created_at,
            senderId: admin_changes.sender_id,
            recipientId: admin_changes.recipient_id,
          })
          .from(admin_changes)
          .where(filters)
          .orderBy(desc(admin_changes.created_at), desc(admin_changes.id))
          .limit(limit)
          .offset(offset);

        const ids = [
          ...new Set(
            rows.flatMap(({ senderId, recipientId }) => [
              senderId,
              recipientId,
            ]),
          ),
        ];
        const today = schoolToday(sql`transaction_timestamp()`);
        const participants = await tx
          .select({ profile: userProfileFields, roles: orderedUserRoles })
          .from(users)
          .leftJoin(
            users_roles,
            and(eq(users_roles.user_id, users.id), activeRoleCondition(today)),
          )
          .where(inArray(users.id, ids))
          .groupBy(users.id);

        return { rows, participants, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async decideTransfer(
    id: string,
    decision: TransferDecision,
    confirm: (transfer: Transfer, participants: Participants) => void,
  ) {
    return this.db.transaction(
      async (tx) => {
        const [origin] = await tx
          .select({
            senderId: admin_changes.sender_id,
            recipientId: admin_changes.recipient_id,
          })
          .from(admin_changes)
          .where(
            and(eq(admin_changes.id, id), eq(admin_changes.action, 'transfer')),
          );
        if (origin === undefined) {
          return undefined;
        }

        await this.lockParticipants(tx, origin);
        const transfer = await this.lockTransfer(tx, id, origin);
        if (transfer === undefined) {
          return undefined;
        }
        const { senderId, recipientId } = transfer;
        const participants = await this.findParticipants(tx, transfer);
        confirm(transfer, participants);

        if (decision === 'accept') {
          // Пока обе записи заблокированы, действующий получатель подхватывает роль.
          await tx
            .insert(users_roles)
            .values({ user_id: recipientId, role: 'admin' })
            .onConflictDoNothing({
              target: [users_roles.user_id, users_roles.role],
            });
          await tx
            .delete(users_roles)
            .where(
              and(
                eq(users_roles.user_id, senderId),
                eq(users_roles.role, 'admin'),
              ),
            );
          await tx.execute(lockUserSessions(senderId));
          await tx.execute(revokeUserSessions(senderId));
        }

        const decidedAt = sql`greatest(${admin_changes.created_at}, statement_timestamp())`;
        const [change] = await tx
          .update(admin_changes)
          .set(
            decision === 'accept'
              ? { accepted_at: decidedAt }
              : { cancelled_at: decidedAt },
          )
          .where(eq(admin_changes.id, id))
          .returning(this.getChangeFields());
        return change;
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async lockParticipants(tx: Transaction, ids: ParticipantIds) {
    const userIds = this.getParticipantIds(ids);
    // Тот же порядок, что у блокировки входа: пользователи, затем роли.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, userIds))
      .orderBy(users.id)
      .for('update');

    await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(inArray(users_roles.user_id, userIds))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');
  }

  private async lockTransfer(
    tx: Transaction,
    id: string,
    { senderId, recipientId }: Required<ParticipantIds>,
  ) {
    const [transfer] = await tx
      .select(this.getChangeFields())
      .from(admin_changes)
      .where(
        and(
          eq(admin_changes.id, id),
          eq(admin_changes.action, 'transfer'),
          eq(admin_changes.sender_id, senderId),
          eq(admin_changes.recipient_id, recipientId),
        ),
      )
      .for('update');
    return transfer;
  }

  private async findChangeSnapshot(
    tx: Transaction,
    { senderId, recipientId, newUser }: AdminChangeSelection,
  ) {
    const ids = { senderId, recipientId };
    const participants = await this.findParticipants(tx, ids);
    const userIds = this.getParticipantIds(ids);
    // Отмена и принятие меняют историю, даже если итоговый набор ролей совпал.
    const [history] = await tx
      .select({
        total: count(),
        accepted: count(admin_changes.accepted_at),
        cancelled: count(admin_changes.cancelled_at),
        outgoingPending: sql`count(*) FILTER (WHERE ${and(
          this.openTransferCondition(),
          eq(admin_changes.sender_id, senderId),
        )})`.mapWith(Number),
      })
      .from(admin_changes)
      .where(
        or(
          inArray(admin_changes.sender_id, userIds),
          inArray(admin_changes.recipient_id, userIds),
        ),
      );

    const [duplicate] =
      newUser === undefined
        ? []
        : await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, newUser.email));
    return { ...participants, history, emailTaken: duplicate !== undefined };
  }

  private async findParticipants(tx: Transaction, ids: ParticipantIds) {
    // При записи отдельный запрос читает состояние после ожидания блокировок.
    const rows = await tx
      .select({
        profile: userProfileFields,
        loginAllowed: sql<boolean>`${loginAllowedCondition()}`,
        role: users_roles.role,
        active: sql<boolean>`${activeRoleCondition()}`,
        roleStart: users_roles.start_date,
        roleEnd: users_roles.end_date,
        roleCreatedAt: sql<string | null>`${users_roles.created_at}::text`,
      })
      .from(users)
      .leftJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(
        and(
          inArray(users.id, this.getParticipantIds(ids)),
          isNull(users.deleted_at),
        ),
      )
      .orderBy(users.id, users_roles.role);

    const account = (id: string | undefined) => {
      const accountRows = rows.filter(({ profile }) => profile.id === id);
      const first = accountRows.at(0);
      if (first === undefined) {
        return undefined;
      }
      return {
        profile: first.profile,
        loginAllowed: first.loginAllowed,
        roles: accountRows.flatMap(
          ({ role, active, roleStart, roleEnd, roleCreatedAt }) =>
            role === null
              ? []
              : [{ role, active, roleStart, roleEnd, roleCreatedAt }],
        ),
      };
    };
    return {
      sender: account(ids.senderId),
      recipient: account(ids.recipientId),
    };
  }

  private getParticipantIds({ senderId, recipientId }: ParticipantIds) {
    return recipientId === undefined ? [senderId] : [senderId, recipientId];
  }

  private openTransferCondition() {
    return and(
      eq(admin_changes.action, 'transfer'),
      isNull(admin_changes.accepted_at),
      isNull(admin_changes.cancelled_at),
    );
  }

  private getChangeFields() {
    return {
      id: admin_changes.id,
      action: admin_changes.action,
      senderId: admin_changes.sender_id,
      recipientId: admin_changes.recipient_id,
      createdAt: admin_changes.created_at,
      acceptedAt: admin_changes.accepted_at,
      cancelledAt: admin_changes.cancelled_at,
    };
  }
}
