import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { staff_dismissals } from './staff-dismissals.js';
import { users } from './users.js';

export const staff_rehires = pgTable(
  'staff_rehires',
  {
    id: uuid().primaryKey().defaultRandom(),
    dismissal_id: uuid().notNull().unique('staff_rehires_dismissal_id_unique'),
    user_id: uuid().notNull(),
    rehired_by: uuid()
      .notNull()
      .references(() => users.id),
    rehired_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    granted_teacher: boolean().notNull(),
    granted_deputy: boolean().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'staff_rehires_dismissal_user_fk',
      columns: [t.dismissal_id, t.user_id],
      foreignColumns: [staff_dismissals.id, staff_dismissals.user_id],
    }),
    check(
      'staff_rehires_granted_roles',
      sql`${t.granted_teacher} OR ${t.granted_deputy}`,
    ),
    check('staff_rehires_no_self_rehire', sql`${t.user_id} <> ${t.rehired_by}`),
  ],
);

export type StaffRehire = typeof staff_rehires.$inferSelect;
export type NewStaffRehire = typeof staff_rehires.$inferInsert;
