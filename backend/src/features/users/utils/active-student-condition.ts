import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, isNotNull, isNull, ne, notExists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function activeStudentCondition() {
  const query = new QueryBuilder();
  const roleOwner = eq(users_roles.user_id, users.id);

  return and(
    isNull(users.deleted_at),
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
