import {
  users,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { and, eq, inArray, or, type SQL } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { activeRoleCondition } from './active-role-condition.js';
import {
  activeUserCondition,
  loginAllowedCondition,
} from './active-user-condition.js';

// Роли и блокировку входа читаем новым запросом после ожидания строк пользователей.
export function schoolWriteRolesForShare(
  actorId: string,
  {
    deputyOnly = false,
    teacherIds = [],
    teacherCondition = activeUserCondition(),
  }: {
    deputyOnly?: boolean;
    teacherIds?: string[];
    teacherCondition?: SQL;
  } = {},
) {
  const actor = and(
    eq(users.id, actorId),
    deputyOnly
      ? eq(users_roles.role, 'deputy')
      : inArray(users_roles.role, ['director', 'deputy']),
    loginAllowedCondition(),
  );
  const teacher =
    teacherIds.length === 0
      ? undefined
      : and(
          inArray(users.id, teacherIds),
          eq(users_roles.role, 'teacher'),
          teacherCondition,
        );

  return new QueryBuilder()
    .select({ userId: users.id, role: users_roles.role })
    .from(users)
    .innerJoin(users_roles, eq(users_roles.user_id, users.id))
    .where(and(activeRoleCondition(), or(actor, teacher)))
    .orderBy(users_roles.user_id, users_roles.role)
    .for('share', { of: users_roles });
}

export function hasSchoolWriteRole(roles: { role: Role }[]) {
  return roles.some(({ role }) => role === 'director' || role === 'deputy');
}
