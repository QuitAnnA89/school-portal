import { pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { weekdaysEnum } from './enums/weekdays-enum.js';
import { visiting_teachers } from './visiting-teachers.js';

export const visiting_teacher_days = pgTable(
  'visiting_teacher_days',
  {
    teacher_id: uuid()
      .references(() => visiting_teachers.teacher_id, { onDelete: 'cascade' })
      .notNull(),
    weekday: weekdaysEnum().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teacher_id, t.weekday] })],
);
export type VisitingTeacherDay = typeof visiting_teacher_days.$inferSelect;
export type NewVisitingTeacherDay = typeof visiting_teacher_days.$inferInsert;
