import { pgEnum } from 'drizzle-orm/pg-core';

export const academicYearStatusEnum = pgEnum('academic_year_statuses', [
  'draft',
  'current',
  'closed',
]);
export type AcademicYearStatus =
  (typeof academicYearStatusEnum.enumValues)[number];
