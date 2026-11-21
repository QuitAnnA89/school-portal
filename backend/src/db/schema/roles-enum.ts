import { pgEnum } from 'drizzle-orm/pg-core';

export const rolesEnum = pgEnum('roles', [
  'admin',
  'student',
  'teacher',
  'director',
  'deputy',
  'parent',
]);
