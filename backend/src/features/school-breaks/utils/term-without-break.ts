import { school_breaks, terms } from '@/infrastructure/db/schema/index.js';
import { and, eq, gte, lte, notExists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function termWithoutBreakCondition(
  academicYearId: number,
  date: string,
) {
  const breaksOnDate = new QueryBuilder()
    .select({ id: school_breaks.id })
    .from(school_breaks)
    .where(
      and(
        eq(school_breaks.academic_year_id, academicYearId),
        lte(school_breaks.start_date, date),
        gte(school_breaks.end_date, date),
      ),
    );

  return and(
    eq(terms.academic_year_id, academicYearId),
    lte(terms.start_date, date),
    gte(terms.end_date, date),
    notExists(breaksOnDate),
  );
}
