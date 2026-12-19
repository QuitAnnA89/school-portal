import { sql } from 'drizzle-orm';
import { check, integer, pgTable, time, timestamp } from 'drizzle-orm/pg-core';
export const bell_times = pgTable(
  'bell_times',
  {
    lesson_number: integer().primaryKey(),
    start_time: time().notNull(),
    end_time: time().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'bell_times_start_time_less_than_end_time',
      sql`${t.start_time} < ${t.end_time}`,
    ),
    check(
      'bell_times_lesson_number_range',
      sql`${t.lesson_number} BETWEEN 1 AND 10`,
    ),
  ],
);
export type BellTime = typeof bell_times.$inferSelect;
export type NewBellTime = typeof bell_times.$inferInsert;
