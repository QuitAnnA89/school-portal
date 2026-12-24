import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, isNotNull, ne, notExists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { activeUserCondition } from './active-user-condition.js';

export function studentAccountCondition() {
  const query = new QueryBuilder();
  const roleOwner = eq(users_roles.user_id, users.id);

  return and(
    isNotNull(users.login),
    exists(
      query
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(and(roleOwner, eq(users_roles.role, 'student'))),
    ),
    notExists(
      query
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(and(roleOwner, ne(users_roles.role, 'student'))),
    ),
  );
}

export function activeStudentCondition() {
  return and(activeUserCondition(), studentAccountCondition());
}
