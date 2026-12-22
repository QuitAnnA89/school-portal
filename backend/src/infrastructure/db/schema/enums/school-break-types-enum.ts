import { pgEnum } from 'drizzle-orm/pg-core';

export const schoolBreakTypeEnum = pgEnum('school_break_types', [
  'vacation',
  'holiday',
]);
export type SchoolBreakType = (typeof schoolBreakTypeEnum.enumValues)[number];
