import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { academicYearStatusEnum } from './enums/index.js';

export const MAX_ACADEMIC_START_YEAR = 2100;

export const academic_years = pgTable(
  'academic_years',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    start_year: integer().unique().notNull(),
    max_class_number: integer().notNull().default(7),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    status: academicYearStatusEnum().notNull().default('draft'),
  },
  (t) => [
    uniqueIndex('one_draft_year')
      .on(t.status)
      .where(sql`${t.status} = 'draft'`),
    uniqueIndex('one_current_year')
      .on(t.status)
      .where(sql`${t.status} = 'current'`),
    check(
      'academic_years_start_year_range',
      sql`${t.start_year} BETWEEN 2001 AND ${MAX_ACADEMIC_START_YEAR}`.inlineParams(),
    ),
    check(
      'academic_years_max_class_number_range',
      sql`${t.max_class_number} BETWEEN 1 AND 11`,
    ),
  ],
);
export type AcademicYear = typeof academic_years.$inferSelect;
export type NewAcademicYear = typeof academic_years.$inferInsert;
