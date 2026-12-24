import { classes } from '@/infrastructure/db/schema/index.js';
import { and, eq, inArray } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function classesInYearForKeyShare(
  academicYearId: number,
  classIds: string[],
) {
  return new QueryBuilder()
    .select({ id: classes.id })
    .from(classes)
    .where(
      and(
        eq(classes.academic_year_id, academicYearId),
        inArray(classes.id, classIds),
      ),
    )
    .orderBy(classes.id)
    .for('key share');
}
