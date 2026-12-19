import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { academicYearStatusEnum } from './enums/academic-year-statuses-enum.js';

export const academic_years = pgTable(
  'academic_years',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    start_year: integer().unique().notNull(),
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
      sql`${t.start_year} BETWEEN 2001 AND 2100`,
    ),
  ],
);
export type AcademicYear = typeof academic_years.$inferSelect;
export type NewAcademicYear = typeof academic_years.$inferInsert;
