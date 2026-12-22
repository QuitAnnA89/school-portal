import { integer, pgTable, primaryKey, timestamp } from 'drizzle-orm/pg-core';
import { grade_types } from './grade-types.js';
import { subjects } from './subjects.js';

export const grade_type_subjects = pgTable(
  'grade_type_subjects',
  {
    grade_type_id: integer()
      .references(() => grade_types.id)
      .notNull(),
    subject_id: integer()
      .references(() => subjects.id)
      .notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.grade_type_id, t.subject_id] })],
);
export type GradeTypeSubject = typeof grade_type_subjects.$inferSelect;
export type NewGradeTypeSubject = typeof grade_type_subjects.$inferInsert;
