import { sql } from 'drizzle-orm';
import {
  check,
  date,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { rolesEnum } from './enums/index.js';
import { users } from './users.js';

export const users_roles = pgTable(
  'users_roles',
  {
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    role: rolesEnum().notNull(),
    start_date: date(),
    end_date: date(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.user_id, t.role] }),
    check(
      'users_roles_deputy_dates',
      sql`(${t.start_date} IS NULL AND ${t.end_date} IS NULL) OR
          (${t.role} = 'deputy' AND ${t.start_date} IS NOT NULL AND ${t.end_date} IS NOT NULL AND ${t.start_date} <= ${t.end_date})`,
    ),
    uniqueIndex('one_director')
      .on(t.role)
      .where(sql`${t.role} = 'director'`),
  ],
);
