import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { classes } from './classes.js';
import { subjects } from './subjects.js';
import { users } from './users.js';

export const class_subjects = pgTable(
  'class_subjects',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    class_id: uuid()
      .references(() => classes.id)
      .notNull(),
    subject_id: integer()
      .references(() => subjects.id)
      .notNull(),
    teacher_id: uuid().references(() => users.id),
    lessons_per_week: integer().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deleted_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    check(
      'class_subjects_lessons_per_week_range',
      sql`${t.lessons_per_week} BETWEEN 1 AND 20`,
    ),
    uniqueIndex('class_subjects_class_id_subject_id_unique').on(
      t.class_id,
      t.subject_id,
    ),
    index('class_subjects_teacher_id').on(t.teacher_id),
  ],
);
export type ClassSubject = typeof class_subjects.$inferSelect;
export type NewClassSubject = typeof class_subjects.$inferInsert;
