import { sql, type SQLWrapper } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export function lowerSubjectName(name: SQLWrapper) {
  return sql`lower(${name} COLLATE pg_catalog.pg_unicode_fast)`;
}

export const subjects = pgTable(
  'subjects',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    name: text().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('subjects_name_unique').on(lowerSubjectName(t.name)),
    check(
      'subjects_name_length',
      sql`char_length(${t.name}) BETWEEN 1 AND 100`,
    ),

    check(
      'subjects_name_trimmed',
      sql`translate(${t.name}, U&'\\0085\\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'`,
    ),
  ],
);

export const subjectNameOrder = sql`${lowerSubjectName(subjects.name)} COLLATE pg_catalog."ru-x-icu"`;

export type Subject = typeof subjects.$inferSelect;
export type NewSubject = typeof subjects.$inferInsert;
