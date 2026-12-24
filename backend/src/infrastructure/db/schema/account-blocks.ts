import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const account_blocks = pgTable(
  'account_blocks',
  {
    id: uuid().primaryKey().defaultRandom(),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    blocked_by: uuid()
      .notNull()
      .references(() => users.id),
    blocked_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    unblocked_by: uuid().references(() => users.id),
    unblocked_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('account_blocks_one_open_per_user')
      .on(t.user_id)
      .where(sql`${t.unblocked_at} IS NULL`),
    check('account_blocks_no_self_block', sql`${t.user_id} <> ${t.blocked_by}`),
    check(
      'account_blocks_no_self_unblock',
      sql`${t.user_id} <> ${t.unblocked_by}`,
    ),
    check(
      'account_blocks_unblock_pair',
      sql`(${t.unblocked_at} IS NULL) = (${t.unblocked_by} IS NULL)`,
    ),
    check(
      'account_blocks_chronology',
      sql`${t.unblocked_at} >= ${t.blocked_at}`,
    ),
  ],
);

export type AccountBlock = typeof account_blocks.$inferSelect;
export type NewAccountBlock = typeof account_blocks.$inferInsert;
