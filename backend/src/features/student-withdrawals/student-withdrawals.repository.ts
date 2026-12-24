import {
  academicYearStateFields,
  getAcademicYearBounds,
} from '@/features/academic-years/utils/index.js';
import {
  CLASS_ROSTER_MANAGERS,
  enrollmentConflictCondition,
} from '@/features/class-students/utils/index.js';
import {
  activeParentCondition,
  activeUserCondition,
  studentAccountCondition,
  unresolvedWithdrawalCondition,
  userNameFields,
  userNameOrder,
  userRoleFields,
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
  refresh_tokens,
  sessions,
  student_withdrawals,
  users,
  users_roles,
  type AcademicYear,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { ReadmitStudentDto } from './dto/index.js';

type Year = Pick<AcademicYear, 'id' | 'status' | 'start_year'>;
type Readmission = ReadmitStudentDto & {
  validateDate: (year: Year, withdrawalDate: string) => void;
};
type WithdrawalSnapshot = Exclude<
  Awaited<ReturnType<StudentWithdrawalsRepository['findPreview']>>,
  string
>;

@Injectable()
export class StudentWithdrawalsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findPreview(studentId: string) {
    return this.db.transaction(
      async (tx) =>
        this.findSnapshot(
          tx,
          studentId,
          await this.findCurrentYear(tx, false),
          false,
        ),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async create(
    studentId: string,
    withdrawalDate: string,
    actorId: string,
    confirm: (snapshot: WithdrawalSnapshot) => string,
  ) {
    return this.db.transaction(async (tx) => {
      const year = await this.findCurrentYear(tx, true);
      const accounts = await this.lockAccounts(tx, actorId, studentId, true);
      if (accounts === undefined) {
        return 'forbidden' as const;
      }

      const snapshot = await this.findSnapshot(tx, studentId, year, true);
      if (typeof snapshot === 'string') {
        return snapshot;
      }
      // Связь могла появиться, пока запрос ожидал блокировку ученика.
      if (snapshot.parents.some(({ id }) => !accounts.has(id))) {
        return 'stale-preview' as const;
      }
      const endDate = confirm(snapshot);

      const now = new Date();
      await tx
        .update(class_students)
        .set({ end_date: endDate, updated_at: now })
        .where(eq(class_students.id, snapshot.period.id));
      const [withdrawal] = await tx
        .insert(student_withdrawals)
        .values({
          class_student_id: snapshot.period.id,
          withdrawal_date: withdrawalDate,
          created_by: actorId,
          created_at: now,
        })
        .returning({ id: student_withdrawals.id });

      await this.revokeStudentSessions(tx, studentId);
      return { id: withdrawal.id, period: snapshot.period, endDate };
    });
  }

  async findByClass(classId: string) {
    return this.db
      .select({
        id: student_withdrawals.id,
        studentId: users.id,
        enrollmentId: class_students.id,
        classId: class_students.class_id,
        startDate: class_students.start_date,
        withdrawalDate: student_withdrawals.withdrawal_date,
        endDate: sql<string>`(${student_withdrawals.withdrawal_date} - 1)::text`,
        name: users.name,
        lastName: users.last_name,
        middleName: users.middle_name,
      })
      .from(class_students)
      .innerJoin(
        student_withdrawals,
        eq(student_withdrawals.class_student_id, class_students.id),
      )
      .innerJoin(users, eq(users.id, class_students.student_id))
      .where(
        and(
          eq(class_students.class_id, classId),
          isNull(student_withdrawals.resolved_at),
        ),
      )
      .orderBy(...userNameOrder, student_withdrawals.id);
  }

  async resolve(id: string, actorId: string, readmission?: Readmission) {
    return this.db.transaction(async (tx) => {
      const [origin] = await tx
        .select({
          studentId: class_students.student_id,
          yearId: classes.academic_year_id,
        })
        .from(student_withdrawals)
        .innerJoin(
          class_students,
          eq(class_students.id, student_withdrawals.class_student_id),
        )
        .innerJoin(classes, eq(classes.id, class_students.class_id))
        .where(eq(student_withdrawals.id, id));
      if (origin === undefined) {
        return 'withdrawal-not-found' as const;
      }

      const targetYearId =
        readmission === undefined
          ? origin.yearId
          : await this.findClassYearId(tx, readmission.classId);
      if (targetYearId === undefined) {
        return 'class-not-found' as const;
      }
      const years = await tx
        .select(this.getYearFields())
        .from(academic_years)
        .where(inArray(academic_years.id, [origin.yearId, targetYearId]))
        .orderBy(academic_years.id)
        .for('share');
      if (readmission !== undefined) {
        const [target] = await tx
          .select({ id: classes.id })
          .from(classes)
          .where(
            and(
              eq(classes.id, readmission.classId),
              eq(classes.academic_year_id, targetYearId),
            ),
          )
          .for('share');
        if (target === undefined) {
          return 'class-not-found' as const;
        }
      }

      if (
        (await this.lockAccounts(tx, actorId, origin.studentId, false)) ===
        undefined
      ) {
        return 'forbidden' as const;
      }

      const withdrawal = await this.lockWithdrawal(tx, id);
      if (withdrawal === undefined) {
        return 'withdrawal-not-found' as const;
      }
      if (withdrawal.resolvedAt !== null) {
        return 'already-resolved' as const;
      }
      const year = years.find(({ id: yearId }) => yearId === targetYearId);
      if (year === undefined || year.status !== 'current') {
        return 'not-current' as const;
      }
      if (
        !withdrawal.endsOnExpectedDate ||
        (readmission === undefined && !withdrawal.periodUnchanged)
      ) {
        return 'period-changed' as const;
      }
      readmission?.validateDate(year, withdrawal.withdrawalDate);

      const startDate = readmission?.startDate ?? withdrawal.startDate;
      const [student] = await tx
        .select({
          hasConflict: enrollmentConflictCondition(
            origin.studentId,
            year.id,
            startDate,
            getAcademicYearBounds(year.start_year).maxDate,
            readmission === undefined ? withdrawal.enrollmentId : undefined,
          ),
        })
        .from(users)
        .where(
          and(
            eq(users.id, origin.studentId),
            isNull(users.deleted_at),
            studentAccountCondition(),
          ),
        );
      if (student === undefined) {
        return 'student-not-found' as const;
      }
      if (student.hasConflict) {
        return 'enrollment-conflict' as const;
      }

      const [period] =
        readmission === undefined
          ? await tx
              .update(class_students)
              .set({ end_date: null })
              .where(eq(class_students.id, withdrawal.enrollmentId))
              .returning(this.getEnrollmentFields())
          : await tx
              .insert(class_students)
              .values({
                class_id: readmission.classId,
                student_id: origin.studentId,
                start_date: startDate,
              })
              .returning(this.getEnrollmentFields());
      await tx
        .update(student_withdrawals)
        .set({
          resolved_at: new Date(),
          resolved_by: actorId,
          new_class_student_id: readmission === undefined ? null : period.id,
        })
        .where(eq(student_withdrawals.id, id));

      return period;
    });
  }

  private async findCurrentYear(tx: Transaction, lock: boolean) {
    const query = tx
      .select(this.getYearFields())
      .from(academic_years)
      .where(eq(academic_years.status, 'current'));
    const [year] = await (lock ? query.for('share') : query);
    return year;
  }

  private getYearFields() {
    return { id: academic_years.id, ...academicYearStateFields };
  }

  private getEnrollmentFields() {
    return {
      id: class_students.id,
      studentId: class_students.student_id,
      classId: class_students.class_id,
      startDate: class_students.start_date,
      endDate: class_students.end_date,
    };
  }

  private async findSnapshot(
    tx: Transaction,
    studentId: string,
    year: Year | undefined,
    lock: boolean,
  ) {
    const [student] = await tx
      .select({ ...userNameFields, withdrawn: unresolvedWithdrawalCondition() })
      .from(users)
      .where(
        and(
          eq(users.id, studentId),
          isNull(users.deleted_at),
          studentAccountCondition(),
        ),
      );
    if (student === undefined) {
      return 'student-not-found' as const;
    }
    if (student.withdrawn) {
      return 'already-withdrawn' as const;
    }
    if (year === undefined) {
      return 'no-open-period' as const;
    }

    const query = tx
      .select({
        ...this.getEnrollmentFields(),
        classNumber: classes.class_number,
        updatedAt: class_students.updated_at,
        // Отмена открывает ту же строку, но не восстанавливает старую версию предпросмотра.
        withdrawalCount: tx.$count(
          student_withdrawals,
          eq(student_withdrawals.class_student_id, class_students.id),
        ),
      })
      .from(class_students)
      .innerJoin(classes, eq(classes.id, class_students.class_id))
      .where(
        and(
          eq(class_students.student_id, studentId),
          eq(classes.academic_year_id, year.id),
          isNull(class_students.end_date),
        ),
      )
      .orderBy(class_students.id)
      .limit(2);
    const [period, anotherPeriod] = await (lock
      ? query.for('update', { of: class_students })
      : query);
    if (period === undefined || anotherPeriod !== undefined) {
      return 'no-open-period' as const;
    }
    const parentsQuery = tx
      .select(userNameFields)
      .from(parent_students)
      .innerJoin(users, eq(users.id, parent_students.parent_id))
      .where(
        and(eq(parent_students.student_id, studentId), activeParentCondition()),
      )
      .orderBy(...userNameOrder);
    const parents = await (lock
      ? parentsQuery.for('share', { of: parent_students })
      : parentsQuery);
    return { student, year, period, parents };
  }

  private async lockAccounts(
    tx: Transaction,
    actorId: string,
    studentId: string,
    lockParents: boolean,
  ) {
    const linkedParents = tx
      .select({ id: parent_students.parent_id })
      .from(parent_students)
      .where(eq(parent_students.student_id, studentId));
    const accounts = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        or(
          inArray(users.id, [actorId, studentId]),
          lockParents ? inArray(users.id, linkedParents) : undefined,
        ),
      )
      .orderBy(users.id)
      .for('update');

    const ids = new Set(accounts.map(({ id }) => id));
    if (!ids.has(actorId)) {
      return undefined;
    }
    const roles = await tx
      .select({
        ...userRoleFields,
        active: sql<boolean>`(${activeUserCondition()})`,
      })
      .from(users_roles)
      .innerJoin(users, eq(users.id, users_roles.user_id))
      .where(inArray(users_roles.user_id, [...ids]))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share', { of: users_roles });
    return roles.some(
      ({ user_id, role, active }) =>
        user_id === actorId &&
        active &&
        CLASS_ROSTER_MANAGERS.some((allowed) => allowed === role),
    )
      ? ids
      : undefined;
  }

  private async findClassYearId(tx: Transaction, classId: string) {
    const [row] = await tx
      .select({ yearId: classes.academic_year_id })
      .from(classes)
      .where(eq(classes.id, classId));
    return row?.yearId;
  }

  private async lockWithdrawal(tx: Transaction, id: string) {
    const [withdrawal] = await tx
      .select({
        enrollmentId: class_students.id,
        startDate: class_students.start_date,
        withdrawalDate: student_withdrawals.withdrawal_date,
        resolvedAt: student_withdrawals.resolved_at,
        periodUnchanged: sql<boolean>`${class_students.updated_at} = ${student_withdrawals.created_at}`,
        endsOnExpectedDate: sql<boolean>`${class_students.end_date} IS NOT DISTINCT FROM (${student_withdrawals.withdrawal_date} - 1)`,
      })
      .from(student_withdrawals)
      .innerJoin(
        class_students,
        eq(class_students.id, student_withdrawals.class_student_id),
      )
      .where(eq(student_withdrawals.id, id))
      .for('update', { of: [class_students, student_withdrawals] });
    return withdrawal;
  }

  private async revokeStudentSessions(tx: Transaction, studentId: string) {
    const owned = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.user_id, studentId))
      .orderBy(sessions.id)
      .for('update');
    if (owned.length === 0) {
      return;
    }

    const ids = owned.map(({ id }) => id);
    const now = new Date();
    await tx
      .update(sessions)
      .set({ revoked_at: now })
      .where(and(inArray(sessions.id, ids), isNull(sessions.revoked_at)));
    await tx
      .update(refresh_tokens)
      .set({ revoked_at: now })
      .where(
        and(
          inArray(refresh_tokens.session_id, ids),
          isNull(refresh_tokens.revoked_at),
        ),
      );
  }
}
