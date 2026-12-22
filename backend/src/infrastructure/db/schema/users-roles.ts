import { sql } from 'drizzle-orm';
import {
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
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.user_id, t.role] }),
    uniqueIndex('one_director')
      .on(t.role)
      .where(sql`${t.role} = 'director'`),
  ],
);
