import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { adminChangeActionEnum } from './enums/index.js';
import { users } from './users.js';

export const admin_changes = pgTable(
  'admin_changes',
  {
    id: uuid().primaryKey().defaultRandom(),
    action: adminChangeActionEnum().notNull(),
    sender_id: uuid()
      .notNull()
      .references(() => users.id),
    recipient_id: uuid()
      .notNull()
      .references(() => users.id),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    accepted_at: timestamp({ withTimezone: true }),
    cancelled_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('admin_changes_sender_id_idx').on(t.sender_id),
    index('admin_changes_recipient_id_idx').on(t.recipient_id),
    uniqueIndex('admin_changes_one_pending_per_sender')
      .on(t.sender_id)
      .where(
        sql`${t.action} = 'transfer' AND ${t.accepted_at} IS NULL AND ${t.cancelled_at} IS NULL`,
      ),
    check(
      'admin_changes_distinct_users',
      sql`${t.sender_id} <> ${t.recipient_id}`,
    ),
    check(
      'admin_changes_action_state',
      sql`(${t.action} = 'add' AND ${t.accepted_at} IS NOT NULL AND ${t.accepted_at} = ${t.created_at} AND ${t.cancelled_at} IS NULL)
        OR (${t.action} = 'transfer' AND (${t.accepted_at} IS NULL OR ${t.cancelled_at} IS NULL))`,
    ),
    check(
      'admin_changes_chronology',
      sql`(${t.accepted_at} IS NULL OR ${t.accepted_at} >= ${t.created_at})
        AND (${t.cancelled_at} IS NULL OR ${t.cancelled_at} >= ${t.created_at})`,
    ),
  ],
);

export type AdminChange = typeof admin_changes.$inferSelect;
export type NewAdminChange = typeof admin_changes.$inferInsert;
