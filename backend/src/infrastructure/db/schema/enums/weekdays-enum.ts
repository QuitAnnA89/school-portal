import { pgEnum } from 'drizzle-orm/pg-core';

export const SCHOOL_WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
] as const;

export const weekdaysEnum = pgEnum('weekdays', [
  ...SCHOOL_WEEKDAYS,
  'saturday',
  'sunday',
]);

export type Weekday = (typeof weekdaysEnum.enumValues)[number];
