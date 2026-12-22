import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { classes } from './classes.js';
import { weekdaysEnum } from './enums/index.js';

export const bell_schedules = pgTable(
  'bell_schedules',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    class_id: uuid()
      .references(() => classes.id)
      .notNull(),
    weekday: weekdaysEnum().notNull(),
    effective_from: date({ mode: 'string' }).notNull(),
    one_off: boolean().notNull().default(false),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('bell_schedules_class_day_date_one_off_unique').on(
      t.class_id,
      t.weekday,
      t.effective_from,
      t.one_off,
    ),
    check(
      'bell_schedules_weekday_school_days',
      sql`${t.weekday} BETWEEN 'monday' AND 'friday'`,
    ),
    check(
      'bell_schedules_one_off_weekday_matches_date',
      sql`NOT ${t.one_off} OR ${t.weekday} IS NOT DISTINCT FROM
        (enum_range(NULL::weekdays))[EXTRACT(ISODOW FROM ${t.effective_from})::integer]`,
    ),
  ],
);

export type BellSchedule = typeof bell_schedules.$inferSelect;
export type NewBellSchedule = typeof bell_schedules.$inferInsert;
