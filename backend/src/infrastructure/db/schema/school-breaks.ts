import { sql } from 'drizzle-orm';
import {
  check,
  date,
  integer,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { academic_years } from './academic-years.js';
import { schoolBreakTypeEnum } from './enums/index.js';
export const school_breaks = pgTable(
  'school_breaks',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    academic_year_id: integer()
      .references(() => academic_years.id)
      .notNull(),
    type: schoolBreakTypeEnum().notNull(),
    name: text().notNull(),
    start_date: date({ mode: 'string' }).notNull(),
    end_date: date({ mode: 'string' }).notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'school_breaks_end_after_start',
      sql`${t.start_date} <= ${t.end_date}`,
    ),
    check(
      'school_breaks_name_length',
      sql`char_length(${t.name}) BETWEEN 1 AND 100`,
    ),
    check(
      'school_breaks_name_trimmed',
      sql`translate(${t.name}, U&'\\0085\\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'`,
    ),
  ],
);
export type SchoolBreak = typeof school_breaks.$inferSelect;
export type NewSchoolBreak = typeof school_breaks.$inferInsert;
