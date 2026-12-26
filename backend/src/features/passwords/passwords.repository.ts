import { revokeEmailVerifications } from '@/features/email-verification/utils/index.js';
import { isSessionActive } from '@/features/sessions/index.js';
import {
  lockUserSessions,
  revokeUserSessions,
  sessionLifetimeFields,
} from '@/features/sessions/utils/index.js';
import {
  accountManagementRolesCondition,
  accountRoleRowsForShare,
  activeCredentialsCondition,
  activeParentCondition,
  activeRoleCondition,
  activeUserCondition,
  canManageAccountRoles,
  getAccountManagementScope,
  noLoginBlockCondition,
  studentAccountCondition,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  parent_students,
  password_changes,
  sessions,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';

@Injectable()
export class PasswordsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findPasswordHash(userId: string) {
    const [user] = await this.db
      .select({ passwordHash: users.password_hash })
      .from(users)
      .where(eq(users.id, userId));

    return user?.passwordHash;
  }

  async changePassword(
    userId: string,
    sessionId: string,
    currentPasswordHash: string,
    newPasswordHash: string,
  ): Promise<boolean> {
    return this.db.transaction(
      async (tx) => {
        await tx.execute(userRowsForLock([userId], 'update'));
        await tx.execute(lockUserSessions(userId));

        const [session] = await tx
          .select(sessionLifetimeFields)
          .from(users)
          .innerJoin(users_roles, eq(users_roles.user_id, users.id))
          .innerJoin(sessions, eq(sessions.user_id, users.id))
          .where(
            and(
              activeCredentialsCondition(userId, currentPasswordHash),
              eq(sessions.id, sessionId),
            ),
          )
          .limit(1);
        if (session === undefined || !isSessionActive(session, new Date())) {
          return false;
        }

        await this.updatePassword(tx, {
          userId,
          changedBy: userId,
          passwordHash: newPasswordHash,
          isTemporary: false,
        });
        return true;
      },
      { isolationLevel: 'read committed' },
    );
  }

  async issueTemporaryPassword(
    userId: string,
    actorId: string,
    actorSessionId: string,
    passwordHash: string,
  ) {
    return this.db.transaction(
      async (tx) => {
        const lockedUsers = userRowsForLock([actorId, userId], 'update').as(
          'locked_users',
        );
        const accounts = await tx
          .select({ id: lockedUsers.id })
          .from(lockedUsers);
        const accountIds = accounts.map(({ id }) => id);
        const lockedRoles =
          accountRoleRowsForShare(accountIds).as('locked_roles');
        const roles = await tx
          .select({ userId: lockedRoles.user_id, role: lockedRoles.role })
          .from(lockedRoles);
        const actorHasParentRole = roles.some(
          (role) => role.userId === actorId && role.role === 'parent',
        );
        const hasParentLink =
          actorHasParentRole &&
          (await this.lockParentLink(tx, actorId, userId));

        await tx.execute(
          lockUserSessions(userId, {
            userId: actorId,
            sessionId: actorSessionId,
          }),
        );
        const [actorSession] = await tx
          .select(sessionLifetimeFields)
          .from(sessions)
          .where(
            and(eq(sessions.id, actorSessionId), eq(sessions.user_id, actorId)),
          );
        if (
          actorSession === undefined ||
          !isSessionActive(actorSession, new Date())
        ) {
          return 'auth-required' as const;
        }

        const rows = await this.findIssueAccounts(
          tx,
          accountIds,
          actorId,
          userId,
        );
        const actor = rows.filter(
          (row) => row.id === actorId && row.loginAllowed,
        );
        const actorRoles = actor.flatMap(({ role }) =>
          role === null ? [] : [role],
        );
        const staffScope = getAccountManagementScope(actorRoles);
        const parentOnly = staffScope !== 'all' && staffScope.length === 0;
        if (parentOnly && !actor.some((row) => row.activeParent)) {
          return 'forbidden' as const;
        }

        const target = rows.filter((row) => row.id === userId);
        const [recipient] = target;
        if (
          recipient === undefined ||
          !target.some((row) => row.role !== null && row.roleIsActive)
        ) {
          return 'not-found' as const;
        }
        if (parentOnly) {
          if (!hasParentLink || !recipient.studentAccount) {
            return 'not-found' as const;
          }
        } else {
          const targetRoles = target.flatMap(({ role }) =>
            role === null ? [] : [role],
          );
          if (!canManageAccountRoles(staffScope, targetRoles)) {
            return 'forbidden' as const;
          }
        }
        if (!recipient.loginAllowed) {
          return 'blocked' as const;
        }

        await this.updatePassword(tx, {
          userId,
          changedBy: actorId,
          passwordHash,
          isTemporary: true,
        });
        return 'issued' as const;
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async lockParentLink(
    tx: Transaction,
    parentId: string,
    studentId: string,
  ) {
    const [link] = await tx
      .select({ parentId: parent_students.parent_id })
      .from(parent_students)
      .where(
        and(
          eq(parent_students.parent_id, parentId),
          eq(parent_students.student_id, studentId),
        ),
      )
      .for('share');
    return link !== undefined;
  }

  private findIssueAccounts(
    tx: Transaction,
    accountIds: string[],
    actorId: string,
    userId: string,
  ) {
    return tx
      .select({
        id: users.id,
        role: users_roles.role,
        roleIsActive: sql<boolean>`${activeRoleCondition()}`,
        loginAllowed: sql<boolean>`${noLoginBlockCondition(users.id)}`,
        activeParent: sql<boolean>`${activeParentCondition()}`,
        studentAccount: sql<boolean>`${studentAccountCondition()}`,
      })
      .from(users)
      .leftJoin(users_roles, accountManagementRolesCondition(actorId, userId))
      .where(and(inArray(users.id, accountIds), activeUserCondition()));
  }

  private async updatePassword(
    tx: Transaction,
    {
      userId,
      changedBy,
      passwordHash,
      isTemporary,
    }: {
      userId: string;
      changedBy: string;
      passwordHash: string;
      isTemporary: boolean;
    },
  ) {
    await tx
      .update(users)
      .set({
        password_hash: passwordHash,
        password_is_temporary: isTemporary,
      })
      .where(eq(users.id, userId));
    await tx.insert(password_changes).values({
      user_id: userId,
      changed_by: changedBy,
    });
    await tx.execute(revokeUserSessions(userId));
    await tx.execute(revokeEmailVerifications(userId));
  }
}
