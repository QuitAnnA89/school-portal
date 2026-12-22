import {
  SCHOOL_WEEKDAYS,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';

export const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function getSchoolWeekday(date: Date): Weekday | undefined {
  return SCHOOL_WEEKDAYS[date.getUTCDay() - 1];
}

export function parseCalendarDate(date: string): Date | undefined {
  if (!CALENDAR_DATE_PATTERN.test(date) || date.startsWith('0000-')) {
    return undefined;
  }

  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    return undefined;
  }

  return parsed;
}
