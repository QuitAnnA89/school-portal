import { pgEnum } from 'drizzle-orm/pg-core';

export const adminChangeActionEnum = pgEnum('admin_change_actions', [
  'add',
  'transfer',
]);

export type AdminChangeAction =
  (typeof adminChangeActionEnum.enumValues)[number];
