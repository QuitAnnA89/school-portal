import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const deputy_appointments = pgTable(
  'deputy_appointments',
  {
    id: uuid().primaryKey().defaultRandom(),
    actor_id: uuid()
      .notNull()
      .references(() => users.id),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    previous_user_id: uuid().references(() => users.id),
    start_date: date(),
    end_date: date(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('deputy_appointments_user_id_idx').on(t.user_id),
    index('deputy_appointments_previous_user_id_idx').on(t.previous_user_id),
    check(
      'deputy_appointments_distinct_actor',
      sql`${t.user_id} <> ${t.actor_id}`,
    ),
    check(
      'deputy_appointments_distinct_previous',
      sql`${t.previous_user_id} IS NULL OR ${t.previous_user_id} <> ${t.user_id}`,
    ),
    check(
      'deputy_appointments_dates',
      sql`(${t.start_date} IS NULL AND ${t.end_date} IS NULL) OR
          (${t.previous_user_id} IS NULL AND ${t.start_date} IS NOT NULL AND ${t.end_date} IS NOT NULL AND ${t.start_date} <= ${t.end_date})`,
    ),
  ],
);
