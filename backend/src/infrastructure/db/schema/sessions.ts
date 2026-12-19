import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    last_activity_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expires_at: timestamp({ withTimezone: true }).notNull(),
    revoked_at: timestamp({ withTimezone: true }),
    remember_me: boolean().notNull().default(false),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.user_id),
    check(
      'sessions_expires_after_created',
      sql`${t.expires_at} > ${t.created_at}`,
    ),
    check(
      'sessions_last_activity_range',
      sql`${t.last_activity_at} >= ${t.created_at} AND ${t.last_activity_at} < ${t.expires_at}`,
    ),
    check(
      'sessions_revoked_after_created',
      sql`${t.revoked_at} IS NULL OR ${t.revoked_at} >= ${t.created_at}`,
    ),
  ],
);

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
