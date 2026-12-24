import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { class_students } from './class-students.js';
import { users } from './users.js';

export const student_withdrawals = pgTable(
  'student_withdrawals',
  {
    id: uuid().primaryKey().defaultRandom(),
    class_student_id: uuid()
      .notNull()
      .references(() => class_students.id),
    withdrawal_date: date().notNull(),
    created_by: uuid()
      .notNull()
      .references(() => users.id),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolved_by: uuid().references(() => users.id),
    resolved_at: timestamp({ withTimezone: true }),
    new_class_student_id: uuid().references(() => class_students.id),
  },
  (t) => [
    index('student_withdrawals_class_student_id_idx').on(t.class_student_id),
    uniqueIndex('student_withdrawals_one_unresolved_per_period')
      .on(t.class_student_id)
      .where(sql`${t.resolved_at} IS NULL`),
    check(
      'student_withdrawals_resolution_pair',
      sql`(${t.resolved_at} IS NULL) = (${t.resolved_by} IS NULL)`,
    ),
    check(
      'student_withdrawals_new_period_requires_resolution',
      sql`${t.new_class_student_id} IS NULL OR (${t.resolved_at} IS NOT NULL AND ${t.new_class_student_id} <> ${t.class_student_id})`,
    ),
  ],
);
