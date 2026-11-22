import { pgEnum } from 'drizzle-orm/pg-core';

export const rolesEnum = pgEnum('roles', [
  'admin',
  'student',
  'teacher',
  'director',
  'deputy',
  'parent',
]);
export type Role = (typeof rolesEnum.enumValues)[number];
