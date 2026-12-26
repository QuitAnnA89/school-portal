import {
  activeRoleCondition,
  ADULT_ROLES,
  loginAllowedCondition,
} from '@/features/users/utils/index.js';
import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, inArray, isNotNull, notExists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function passwordResetAccountCondition() {
  const owner = eq(users_roles.user_id, users.id);
  return and(
    loginAllowedCondition(),
    isNotNull(users.email_verified_at),
    exists(
      new QueryBuilder()
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(
          and(
            owner,
            inArray(users_roles.role, [...ADULT_ROLES, 'deputy', 'director']),
            activeRoleCondition(),
          ),
        ),
    ),
    notExists(
      new QueryBuilder()
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(and(owner, inArray(users_roles.role, ['student', 'admin']))),
    ),
  );
}
