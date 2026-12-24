import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, isNotNull, notExists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { activeUserCondition } from './active-user-condition.js';

export function activeParentCondition() {
  const query = new QueryBuilder();
  const roleOwner = eq(users_roles.user_id, users.id);
  return and(
    activeUserCondition(),
    isNotNull(users.email),
    exists(
      query
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(and(roleOwner, eq(users_roles.role, 'parent'))),
    ),
    notExists(
      query
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(and(roleOwner, eq(users_roles.role, 'student'))),
    ),
  );
}
