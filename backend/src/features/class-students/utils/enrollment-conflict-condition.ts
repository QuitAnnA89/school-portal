import {
  academic_years,
  class_students,
  classes,
} from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, gt, gte, isNull, lte, ne, or } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function enrollmentConflictCondition(
  studentId: string,
  academicYearId: number,
  startDate: string,
  yearEndDate: string,
  reopeningPeriodId?: string,
) {
  return exists(
    new QueryBuilder()
      .select({ id: class_students.id })
      .from(class_students)
      .innerJoin(classes, eq(classes.id, class_students.class_id))
      .innerJoin(
        academic_years,
        eq(academic_years.id, classes.academic_year_id),
      )
      .where(
        and(
          eq(class_students.student_id, studentId),
          reopeningPeriodId === undefined
            ? undefined
            : ne(class_students.id, reopeningPeriodId),
          or(
            and(
              eq(academic_years.id, academicYearId),
              lte(class_students.start_date, yearEndDate),
              or(
                isNull(class_students.end_date),
                gte(class_students.end_date, startDate),
              ),
            ),
            and(
              ne(academic_years.id, academicYearId),
              ne(academic_years.status, 'closed'),
              isNull(class_students.end_date),
            ),
            reopeningPeriodId === undefined
              ? undefined
              : gt(class_students.start_date, startDate),
          ),
        ),
      ),
  );
}
