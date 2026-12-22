import { sql } from 'drizzle-orm';
import {
  check,
  date,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { academic_years } from './academic-years.js';

export const terms = pgTable(
  'terms',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    number: integer().notNull(),
    academic_year_id: integer()
      .references(() => academic_years.id)
      .notNull(),
    start_date: date({ mode: 'string' }).notNull(),
    end_date: date({ mode: 'string' }).notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('terms_number_range', sql`${t.number} BETWEEN 1 AND 3`),
    check(
      'terms_start_date_less_than_end_date',
      sql`${t.start_date} < ${t.end_date}`,
    ),
    uniqueIndex('terms_academic_year_id_number_unique').on(
      t.academic_year_id,
      t.number,
    ),
  ],
);
export type Term = typeof terms.$inferSelect;
export type NewTerm = typeof terms.$inferInsert;
