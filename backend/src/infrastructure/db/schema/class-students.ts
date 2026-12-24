import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { classes } from './classes.js';
import { users } from './users.js';

export const class_students = pgTable(
  'class_students',
  {
    id: uuid().primaryKey().defaultRandom(),
    class_id: uuid()
      .notNull()
      .references(() => classes.id),
    student_id: uuid()
      .notNull()
      .references(() => users.id),
    start_date: date().notNull(),
    end_date: date(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('class_students_student_id_start_date_unique').on(
      t.student_id,
      t.start_date,
    ),
    index('class_students_class_id_start_date_idx').on(
      t.class_id,
      t.start_date,
    ),
    check(
      'class_students_end_after_start',
      sql`${t.end_date} >= ${t.start_date}`,
    ),
  ],
);

export type ClassStudent = typeof class_students.$inferSelect;
export type NewClassStudent = typeof class_students.$inferInsert;
