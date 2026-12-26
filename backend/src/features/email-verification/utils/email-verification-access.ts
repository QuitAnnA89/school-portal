import {
  accountManagementRolesCondition,
  activeRoleCondition,
  activeUserCondition,
  canManageAccountRoles,
  getAccountManagementScope,
  noLoginBlockCondition,
} from '@/features/users/utils/index.js';
import {
  users,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { and, eq, or, sql, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function emailVerificationParticipants(
  actorId: string | SQLWrapper,
  userId: string | SQLWrapper,
) {
  return new QueryBuilder()
    .select({
      id: users.id,
      role: users_roles.role,
      roleIsActive: sql<boolean>`coalesce(${activeRoleCondition()}, false)`.as(
        'role_is_active',
      ),
      email: users.email,
      verified: sql<boolean>`${users.email_verified_at} IS NOT NULL`.as(
        'email_verified',
      ),
      passwordIsTemporary: users.password_is_temporary,
      loginAllowed: sql<boolean>`${noLoginBlockCondition(users.id)}`.as(
        'login_allowed',
      ),
    })
    .from(users)
    .leftJoin(users_roles, accountManagementRolesCondition(actorId, userId))
    .where(
      and(
        or(eq(users.id, actorId), eq(users.id, userId)),
        activeUserCondition(),
      ),
    );
}

export function emailVerificationParticipantFields(
  participants: ReturnType<
    ReturnType<typeof emailVerificationParticipants>['as']
  >,
) {
  return {
    id: participants.id,
    role: participants.role,
    roleIsActive: participants.roleIsActive,
    email: participants.email,
    verified: participants.verified,
    passwordIsTemporary: participants.passwordIsTemporary,
    loginAllowed: participants.loginAllowed,
  };
}

export function getEmailVerificationAccess(
  rows: {
    id: string;
    role: Role | null;
    roleIsActive: boolean;
    email: string | null;
    verified: boolean;
    passwordIsTemporary: boolean;
    loginAllowed: boolean;
  }[],
  actorId: string,
  userId: string,
) {
  const target = rows.filter(({ id }) => id === userId);
  const [recipient] = target;
  if (
    recipient === undefined ||
    recipient.email === null ||
    !target.some(({ role, roleIsActive }) => role !== null && roleIsActive) ||
    target.some(({ role }) => role === 'student')
  ) {
    return 'not-found' as const;
  }
  if (actorId !== userId) {
    const actorRoles = rows.flatMap(
      ({ id, role, roleIsActive, loginAllowed }) =>
        id === actorId && role !== null && roleIsActive && loginAllowed
          ? [role]
          : [],
    );
    const targetRoles = target.flatMap(({ role }) =>
      role === null ? [] : [role],
    );
    if (
      !canManageAccountRoles(getAccountManagementScope(actorRoles), targetRoles)
    ) {
      return 'forbidden' as const;
    }
  }
  if (!recipient.loginAllowed) {
    return 'blocked' as const;
  }
  return {
    email: recipient.email,
    verified: recipient.verified,
    passwordIsTemporary: recipient.passwordIsTemporary,
  };
}
