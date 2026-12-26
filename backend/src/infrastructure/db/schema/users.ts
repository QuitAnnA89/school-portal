import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().unique(),
    email_verified_at: timestamp({ withTimezone: true }),
    login: text().unique(),
    password_hash: text().notNull(),
    password_is_temporary: boolean().notNull().default(false),
    name: text().notNull(),
    middle_name: text(),
    last_name: text().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deleted_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('users_email_normalized', sql`${t.email} = lower(trim(${t.email}))`),
    check('users_email_not_empty', sql`${t.email} IS NULL OR ${t.email} <> ''`),
    check(
      'users_verified_email_present',
      sql`${t.email_verified_at} IS NULL OR ${t.email} IS NOT NULL`,
    ),
    check(
      'users_email_trimmed',
      sql`translate(${t.email}, U&'\\0085\\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'`,
    ),
    check('users_login_not_empty', sql`${t.login} IS NULL OR ${t.login} <> ''`),
    check('users_login_format', sql`${t.login} COLLATE "C" ~ '^[a-z0-9.]*$'`),
    check(
      'users_one_identifier',
      sql`(${t.email} IS NOT NULL) <> (${t.login} IS NOT NULL)`,
    ),
  ],
);
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
