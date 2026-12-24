import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const parent_students = pgTable(
  'parent_students',
  {
    parent_id: uuid()
      .notNull()
      .references(() => users.id),
    student_id: uuid()
      .notNull()
      .references(() => users.id),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.parent_id, t.student_id] }),
    index('parent_students_student_id_idx').on(t.student_id),
    check(
      'parent_students_distinct_users',
      sql`${t.parent_id} <> ${t.student_id}`,
    ),
  ],
);

export type ParentStudent = typeof parent_students.$inferSelect;
export type NewParentStudent = typeof parent_students.$inferInsert;
