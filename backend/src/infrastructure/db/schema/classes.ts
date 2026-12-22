import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { academic_years } from './academic-years.js';
import { users } from './users.js';

export const classes = pgTable(
  'classes',
  {
    id: uuid().primaryKey().defaultRandom(),
    class_number: integer().notNull(),
    academic_year_id: integer()
      .references(() => academic_years.id)
      .notNull(),
    homeroom_teacher_id: uuid().references(() => users.id),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'classes_class_number_range',
      sql`${t.class_number} BETWEEN 1 AND 11`,
    ),
    unique('classes_number_year_unique').on(t.class_number, t.academic_year_id),
    unique('classes_homeroom_teacher_year_unique').on(
      t.homeroom_teacher_id,
      t.academic_year_id,
    ),
  ],
);
export type SchoolClass = typeof classes.$inferSelect;
export type NewSchoolClass = typeof classes.$inferInsert;
