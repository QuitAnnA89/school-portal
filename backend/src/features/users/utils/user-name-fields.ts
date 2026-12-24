import { users } from '@/infrastructure/db/schema/index.js';
import { sql, type SQLWrapper } from 'drizzle-orm';

export const userNameFields = {
  id: users.id,
  name: users.name,
  last_name: users.last_name,
  middle_name: users.middle_name,
};

export const userProfileFields = {
  ...userNameFields,
  email: users.email,
  login: users.login,
};

export function lowerUserText(value: SQLWrapper) {
  return sql`lower(${value} COLLATE pg_catalog.pg_unicode_fast)`;
}

export const userNameOrder = [
  sql`${lowerUserText(users.last_name)} COLLATE pg_catalog."ru-x-icu"`,
  sql`${lowerUserText(users.name)} COLLATE pg_catalog."ru-x-icu"`,
  sql`${lowerUserText(users.middle_name)} COLLATE pg_catalog."ru-x-icu" NULLS LAST`,
  users.id,
];
