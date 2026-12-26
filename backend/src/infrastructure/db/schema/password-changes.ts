import { sql } from 'drizzle-orm';
import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const password_changes = pgTable('password_changes', {
  id: uuid().primaryKey().defaultRandom(),
  user_id: uuid()
    .notNull()
    .references(() => users.id),
  changed_by: uuid()
    .notNull()
    .references(() => users.id),
  changed_at: timestamp({ withTimezone: true })
    .notNull()
    .default(sql`statement_timestamp()`),
});

export type PasswordChange = typeof password_changes.$inferSelect;
export type NewPasswordChange = typeof password_changes.$inferInsert;
