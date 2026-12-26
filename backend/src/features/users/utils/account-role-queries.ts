import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import { and, eq, inArray, or, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import {
  activeOrScheduledRoleCondition,
  activeRoleCondition,
  schoolToday,
} from './active-role-condition.js';
import { userRoleFields } from './user-role-fields.js';

export function accountRoleRowsForShare(userIds: string[]) {
  return new QueryBuilder()
    .select(userRoleFields)
    .from(users_roles)
    .where(inArray(users_roles.user_id, userIds))
    .orderBy(users_roles.user_id, users_roles.role)
    .for('share');
}

export function accountManagementRolesCondition(
  actorId: string | SQLWrapper,
  userId: string | SQLWrapper,
) {
  const today = schoolToday();
  return and(
    eq(users_roles.user_id, users.id),
    or(
      and(eq(users.id, actorId), activeRoleCondition(today)),
      and(eq(users.id, userId), activeOrScheduledRoleCondition(today)),
    ),
  );
}
