import {
  users,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { and, eq, inArray, or } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { activeRoleCondition } from './active-role-condition.js';
import {
  activeUserCondition,
  noLoginBlockCondition,
} from './active-user-condition.js';

export function classAssignmentUsersForShare(
  actorId: string,
  teacherId: string | null | undefined,
) {
  return new QueryBuilder()
    .select({ id: users.id })
    .from(users)
    .where(
      teacherId == null
        ? eq(users.id, actorId)
        : inArray(users.id, [actorId, teacherId]),
    )
    .orderBy(users.id)
    .for('share');
}

// Роли и блокировку входа читаем новым запросом после ожидания строк пользователей.
export function classAssignmentRolesForShare(
  actorId: string,
  teacherId: string | null | undefined,
) {
  const actor = and(
    eq(users.id, actorId),
    inArray(users_roles.role, ['director', 'deputy']),
    noLoginBlockCondition(users.id),
  );
  const teacher =
    teacherId == null
      ? undefined
      : and(eq(users.id, teacherId), eq(users_roles.role, 'teacher'));

  return new QueryBuilder()
    .select({ role: users_roles.role })
    .from(users)
    .innerJoin(users_roles, eq(users_roles.user_id, users.id))
    .where(
      and(activeUserCondition(), activeRoleCondition(), or(actor, teacher)),
    )
    .orderBy(users_roles.user_id, users_roles.role)
    .for('share', { of: users_roles })
    .as('class_assignment_roles');
}

export function getClassAssignmentError(
  roles: { role: Role }[],
  teacherId: string | null | undefined,
) {
  if (!roles.some(({ role }) => role === 'director' || role === 'deputy')) {
    return 'forbidden' as const;
  }
  if (teacherId != null && !roles.some(({ role }) => role === 'teacher')) {
    return 'teacher-not-found' as const;
  }
}
