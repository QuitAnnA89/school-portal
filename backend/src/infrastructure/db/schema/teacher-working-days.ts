import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { weekdaysEnum } from './enums/index.js';
import { users } from './users.js';

export const teacher_working_days = pgTable(
  'teacher_working_days',
  {
    teacher_id: uuid()
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    weekday: weekdaysEnum().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.teacher_id, t.weekday] }),
    check(
      'teacher_working_days_weekday_school_days',
      sql`${t.weekday} BETWEEN 'monday' AND 'friday'`,
    ),
  ],
);

export type TeacherWorkingDay = typeof teacher_working_days.$inferSelect;
export type NewTeacherWorkingDay = typeof teacher_working_days.$inferInsert;
