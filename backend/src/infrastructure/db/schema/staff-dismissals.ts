import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const staff_dismissals = pgTable(
  'staff_dismissals',
  {
    id: uuid().primaryKey().defaultRandom(),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    dismissed_by: uuid()
      .notNull()
      .references(() => users.id),
    dismissed_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removed_teacher: boolean().notNull(),
    removed_deputy: boolean().notNull(),
  },
  (t) => [
    index('staff_dismissals_user_date_idx').on(
      t.user_id,
      t.dismissed_at.desc(),
      t.id.desc(),
    ),
    unique('staff_dismissals_id_user_id_unique').on(t.id, t.user_id),
    check(
      'staff_dismissals_removed_roles',
      sql`${t.removed_teacher} OR ${t.removed_deputy}`,
    ),
    check(
      'staff_dismissals_no_self_dismissal',
      sql`${t.user_id} <> ${t.dismissed_by}`,
    ),
  ],
);

export type StaffDismissal = typeof staff_dismissals.$inferSelect;
export type NewStaffDismissal = typeof staff_dismissals.$inferInsert;
