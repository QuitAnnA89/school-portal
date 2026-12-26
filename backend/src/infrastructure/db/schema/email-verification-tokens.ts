import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const email_verification_tokens = pgTable(
  'email_verification_tokens',
  {
    id: uuid().primaryKey(),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    requested_by: uuid()
      .notNull()
      .references(() => users.id),
    previous_email: text().notNull(),
    email: text().notNull(),
    token_hash: text().notNull().unique(),
    created_at: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp()`),
    expires_at: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp() + interval '15 minutes'`),
    used_at: timestamp({ withTimezone: true }),
    revoked_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('email_verification_tokens_id_user_id_unique').on(t.id, t.user_id),
    uniqueIndex('email_verification_tokens_one_open')
      .on(t.user_id)
      .where(sql`${t.used_at} IS NULL AND ${t.revoked_at} IS NULL`),
    check(
      'email_verification_tokens_email_normalized',
      sql`${t.email} <> '' AND ${t.email} = lower(trim(${t.email}))
        AND translate(${t.email}, U&'\\0085\\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'
        AND ${t.previous_email} <> '' AND ${t.previous_email} = lower(trim(${t.previous_email}))
        AND translate(${t.previous_email}, U&'\\0085\\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'`,
    ),
    check(
      'email_verification_tokens_hash_format',
      sql`${t.token_hash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'email_verification_tokens_time',
      sql`${t.expires_at} > ${t.created_at}
        AND (${t.used_at} IS NULL OR (${t.used_at} >= ${t.created_at} AND ${t.used_at} < ${t.expires_at}))
        AND (${t.revoked_at} IS NULL OR ${t.revoked_at} >= ${t.created_at})
        AND (${t.used_at} IS NULL OR ${t.revoked_at} IS NULL)`,
    ),
  ],
);
