import {
  activeOrScheduledRoleCondition,
  schoolToday,
} from '@/features/users/utils/index.js';
import {
  deputy_appointments,
  staff_dismissals,
  staff_rehires,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  notExists,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

export function staffAdultCondition() {
  return and(
    isNull(users.deleted_at),
    isNotNull(users.email),
    notExists(
      new QueryBuilder()
        .select({ userId: users_roles.user_id })
        .from(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.id),
            eq(users_roles.role, 'student'),
          ),
        ),
    ),
  );
}

export function latestStaffDismissalId(userId: SQLWrapper) {
  const recent = alias(staff_dismissals, 'latest_staff_dismissal');
  return new QueryBuilder()
    .select({ id: recent.id })
    .from(recent)
    .where(eq(recent.user_id, userId))
    .orderBy(
      sql`${recent.dismissed_at} DESC NULLS LAST`,
      sql`${recent.id} DESC NULLS LAST`,
    )
    .limit(1);
}

export function unresolvedStaffDismissalCondition(today = schoolToday()) {
  return and(
    notExists(
      new QueryBuilder()
        .select({ id: staff_rehires.id })
        .from(staff_rehires)
        .where(eq(staff_rehires.dismissal_id, staff_dismissals.id)),
    ),
    // У назначения до миграции может уже закончиться срок или должность могли передать.
    notExists(
      new QueryBuilder()
        .select({ id: deputy_appointments.id })
        .from(deputy_appointments)
        .where(
          and(
            eq(deputy_appointments.user_id, users.id),
            gt(deputy_appointments.created_at, staff_dismissals.dismissed_at),
          ),
        ),
    ),
    notExists(
      new QueryBuilder()
        .select({ userId: users_roles.user_id })
        .from(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.id),
            inArray(users_roles.role, ['teacher', 'deputy']),
            activeOrScheduledRoleCondition(today),
          ),
        ),
    ),
  );
}

export function hasOpenStaffDismissal() {
  return exists(
    new QueryBuilder()
      .select({ id: staff_dismissals.id })
      .from(staff_dismissals)
      .where(
        and(
          eq(staff_dismissals.id, latestStaffDismissalId(users.id)),
          unresolvedStaffDismissalCondition(),
        ),
      ),
  );
}
