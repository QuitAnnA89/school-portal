import { pgEnum } from 'drizzle-orm/pg-core';

export const weekdaysEnum = pgEnum('weekdays', [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

export type Weekday = (typeof weekdaysEnum.enumValues)[number];
