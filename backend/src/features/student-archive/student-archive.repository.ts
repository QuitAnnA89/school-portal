import {
  activeParentCondition,
  getUserSearchExpressions,
  studentAccountCondition,
  userNameFields,
  userNameOrder,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  parent_students,
  student_withdrawals,
  users,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { StudentArchiveStatus } from './interfaces/index.js';

@Injectable()
export class StudentArchiveRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findStudents(
    search: string | undefined,
    status: StudentArchiveStatus | undefined,
    page: number,
    limit: number,
  ) {
    const { matches, rank } = getUserSearchExpressions(search);
    const offset = (page - 1) * limit;

    return this.db.transaction(
      async (tx) => {
        const lastPeriod = this.findPeriods(tx, users.id)
          .limit(1)
          .as('last_period');
        const filters = and(
          this.getStudentCondition(),
          matches,
          status === undefined
            ? isNotNull(lastPeriod.archiveStatus)
            : eq(lastPeriod.archiveStatus, status),
        );

        const [{ total }] = await tx
          .select({ total: count() })
          .from(users)
          .innerJoinLateral(lastPeriod, sql`true`)
          .where(filters);
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            student: this.getStudentFields(),
            // Фильтр списка исключает NULL для обоих вариантов запроса.
            status: sql<StudentArchiveStatus>`${lastPeriod.archiveStatus}`,
            lastPeriod: lastPeriod.period,
          })
          .from(users)
          .innerJoinLateral(lastPeriod, sql`true`)
          .where(filters)
          .orderBy(...(rank ? [rank] : []), ...userNameOrder)
          .limit(limit)
          .offset(offset);

        return { rows, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async findStudentById(studentId: string) {
    return this.db.transaction(
      async (tx) => {
        const [student] = await tx
          .select(this.getStudentFields())
          .from(users)
          .where(and(eq(users.id, studentId), this.getStudentCondition()));
        if (student === undefined) {
          return undefined;
        }

        const parents = await tx
          .select(userNameFields)
          .from(parent_students)
          .innerJoin(users, eq(users.id, parent_students.parent_id))
          .where(
            and(
              eq(parent_students.student_id, studentId),
              activeParentCondition(),
            ),
          )
          .orderBy(...userNameOrder);
        const periods = await this.findPeriods(tx, studentId);

        return { student, parents, periods };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private getStudentCondition() {
    return and(isNull(users.deleted_at), studentAccountCondition());
  }

  private getStudentFields() {
    return {
      ...userNameFields,
      // studentAccountCondition проверяет наличие логина.
      login: sql<string>`${users.login}`,
    };
  }

  private findPeriods(tx: Transaction, studentId: string | typeof users.id) {
    const nextYear = alias(academic_years, 'next_year');
    const withdrawal = tx
      .select({
        id: student_withdrawals.id,
        withdrawalDate: student_withdrawals.withdrawal_date,
        resolvedAt: student_withdrawals.resolved_at,
        newEnrollmentId: student_withdrawals.new_class_student_id,
      })
      .from(student_withdrawals)
      .where(
        and(
          eq(student_withdrawals.class_student_id, class_students.id),
          or(
            isNull(student_withdrawals.resolved_at),
            isNotNull(student_withdrawals.new_class_student_id),
          ),
        ),
      )
      .orderBy(
        sql`${student_withdrawals.resolved_at} DESC NULLS FIRST`,
        desc(student_withdrawals.id),
      )
      .limit(1)
      .as('withdrawal');
    const activeWithdrawal = and(
      isNotNull(withdrawal.id),
      isNull(withdrawal.resolvedAt),
    );

    return tx
      .select({
        period: {
          id: class_students.id,
          academicYearId: classes.academic_year_id,
          startYear: academic_years.start_year,
          yearStatus: academic_years.status,
          classId: class_students.class_id,
          classNumber: classes.class_number,
          startDate: class_students.start_date,
          endDate: class_students.end_date,
          withdrawalId: sql<
            string | null
          >`CASE WHEN ${activeWithdrawal} THEN ${withdrawal.id} END`.as(
            'withdrawal_id',
          ),
          withdrawalDate: withdrawal.withdrawalDate,
          newEnrollmentId: withdrawal.newEnrollmentId,
        },
        archiveStatus: sql<StudentArchiveStatus | null>`CASE
          WHEN ${activeWithdrawal} THEN 'withdrawn'
          WHEN ${withdrawal.id} IS NULL
            AND ${academic_years.status} = 'closed'
            AND ${class_students.end_date} = make_date(${academic_years.start_year} + 1, 8, 31)
            AND ${classes.class_number} = ${nextYear.max_class_number} THEN 'graduated'
        END`.as('archive_status'),
      })
      .from(class_students)
      .innerJoin(classes, eq(classes.id, class_students.class_id))
      .innerJoin(
        academic_years,
        eq(academic_years.id, classes.academic_year_id),
      )
      .leftJoin(
        nextYear,
        and(
          eq(nextYear.start_year, sql`${academic_years.start_year} + 1`),
          inArray(nextYear.status, ['current', 'closed']),
        ),
      )
      .leftJoinLateral(withdrawal, sql`true`)
      .where(eq(class_students.student_id, studentId))
      .orderBy(desc(class_students.start_date));
  }
}
