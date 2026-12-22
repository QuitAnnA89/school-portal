import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const grade_types = pgTable(
  'grade_types',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    name: text().notNull().unique(),
    weight: integer().notNull(),
    is_paired: boolean().default(false).notNull(),
    applies_to_all: boolean().default(false).notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [check('grade_types_weight_greater_than_zero', sql`${t.weight} > 0`)],
);
export type GradeType = typeof grade_types.$inferSelect;
export type NewGradeType = typeof grade_types.$inferInsert;
