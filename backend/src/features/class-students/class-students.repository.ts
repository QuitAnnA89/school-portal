import { academicYearStateFields } from '@/features/academic-years/utils/index.js';
import {
  activeRoleCondition,
  activeStudentCondition,
  noLoginBlockCondition,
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
  users,
  users_roles,
  type NewClassStudent,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { UpdateClassStudentDto } from './dto/index.js';
import {
  CLASS_ROSTER_MANAGERS,
  enrollmentConflictCondition,
  type validateEnrollment,
} from './utils/index.js';

@Injectable()
export class ClassStudentsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByClassIdAndDate(classId: string, date: string) {
    return this.db
      .select({
        id: class_students.id,
        student: userNameFields,
        start_date: class_students.start_date,
        end_date: class_students.end_date,
      })
      .from(class_students)
      .innerJoin(users, eq(users.id, class_students.student_id))
      .where(
        and(
          eq(class_students.class_id, classId),
          lte(class_students.start_date, date),
          or(
            isNull(class_students.end_date),
            gte(class_students.end_date, date),
          ),
        ),
      )
      .orderBy(...userNameOrder);
  }

  async create(
    data: Pick<NewClassStudent, 'class_id' | 'student_id' | 'start_date'>,
    actorId: string,
    validate: typeof validateEnrollment,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ id: academic_years.id, ...academicYearStateFields })
        .from(academic_years)
        .innerJoin(classes, eq(classes.academic_year_id, academic_years.id))
        .where(eq(classes.id, data.class_id))
        .for('share', { of: [academic_years, classes] });
      if (year === undefined) {
        return 'class-not-found' as const;
      }

      const lockedIds = await this.lockAccountsForEnrollment(
        tx,
        actorId,
        data.student_id,
      );
      const actorRoles = await this.lockEnrollmentRoles(tx, actorId, lockedIds);
      const yearEndDate = validate(year, actorRoles, data.start_date);
      if (!lockedIds.includes(data.student_id)) {
        return 'student-not-found' as const;
      }

      const student = await this.findStudentWithEnrollmentConflict(
        tx,
        data.student_id,
        year.id,
        data.start_date,
        yearEndDate,
      );
      if (student === undefined) {
        return 'student-not-found' as const;
      }
      if (student.hasConflict) {
        return 'already-enrolled' as const;
      }

      const [created] = await tx
        .insert(class_students)
        .values(data)
        .returning(this.getEnrollmentFields());
      return created;
    });
  }

  async updateClass(
    classId: string,
    enrollmentId: string,
    { targetClassId, expectedYearStatus }: UpdateClassStudentDto,
    actorId: string,
  ) {
    return this.db.transaction(
      async (tx) => {
        const year = await this.lockSourceYear(
          tx,
          classId,
          targetClassId,
          enrollmentId,
        );
        if (year === undefined) {
          return 'class-not-found' as const;
        }
        if (year.status === 'closed') {
          return 'year-closed' as const;
        }
        if (classId === targetClassId) {
          return 'same-class' as const;
        }
        if (year.id !== year.targetYearId) {
          return 'different-years' as const;
        }
        if (year.status !== expectedYearStatus) {
          return 'enrollment-changed' as const;
        }

        const { studentId } = year;
        if (studentId === null) {
          return 'enrollment-not-found' as const;
        }

        const lockedIds = await this.lockAccountsForEnrollment(
          tx,
          actorId,
          studentId,
        );
        if (
          !(await this.lockClassesInYear(tx, year.id, classId, targetClassId))
        ) {
          return 'class-not-found' as const;
        }

        const [period] = await tx
          .select({
            classId: class_students.class_id,
            studentId: class_students.student_id,
            endDate: class_students.end_date,
          })
          .from(class_students)
          .where(eq(class_students.id, enrollmentId))
          .for('update');
        const actorRoles = await this.lockEnrollmentRoles(
          tx,
          actorId,
          lockedIds,
        );
        if (!CLASS_ROSTER_MANAGERS.some((role) => actorRoles.includes(role))) {
          return 'forbidden' as const;
        }
        if (period === undefined) {
          return 'enrollment-not-found' as const;
        }
        if (
          period.classId !== classId ||
          period.studentId !== studentId ||
          period.endDate !== null
        ) {
          return 'enrollment-changed' as const;
        }

        const [student] = await tx
          .select({ withdrawn: unresolvedWithdrawalCondition() })
          .from(users)
          .where(
            and(
              eq(users.id, studentId),
              isNull(users.deleted_at),
              studentAccountCondition(),
            ),
          );
        if (student?.withdrawn) {
          return 'enrollment-changed' as const;
        }
        if (student === undefined || !lockedIds.includes(studentId)) {
          return 'student-not-found' as const;
        }

        const [updated] = await tx
          .update(class_students)
          .set({ class_id: targetClassId })
          .where(eq(class_students.id, enrollmentId))
          .returning(this.getEnrollmentFields());
        return updated;
      },
      { isolationLevel: 'read committed' },
    );
  }

  private getEnrollmentFields() {
    return {
      id: class_students.id,
      class_id: class_students.class_id,
      student_id: class_students.student_id,
      start_date: class_students.start_date,
      end_date: class_students.end_date,
    };
  }

  private async lockSourceYear(
    tx: Transaction,
    classId: string,
    targetClassId: string,
    enrollmentId: string,
  ) {
    const target = alias(classes, 'target_class');
    const [year] = await tx
      .select({
        id: academic_years.id,
        status: academic_years.status,
        targetYearId: target.academic_year_id,
        studentId: class_students.student_id,
      })
      .from(academic_years)
      .innerJoin(classes, eq(classes.academic_year_id, academic_years.id))
      .innerJoin(target, eq(target.id, targetClassId))
      .leftJoin(class_students, eq(class_students.id, enrollmentId))
      .where(eq(classes.id, classId))
      .for('share', { of: academic_years });
    return year;
  }

  private async lockClassesInYear(
    tx: Transaction,
    yearId: number,
    classId: string,
    targetClassId: string,
  ) {
    // KEY SHARE защищает ключи классов до записи периода.
    // Как при смене руководителя, аккаунты блокируются раньше классов.
    const lockedClasses = await tx
      .select({ id: classes.id })
      .from(classes)
      .where(
        and(
          eq(classes.academic_year_id, yearId),
          inArray(classes.id, [classId, targetClassId]),
        ),
      )
      .orderBy(classes.id)
      .for('key share');
    return lockedClasses.length === 2;
  }

  private async lockAccountsForEnrollment(
    tx: Transaction,
    actorId: string,
    studentId: string,
  ) {
    // Блокировка ученика сериализует изменения зачислений, в том числе в разные годы.
    const accounts = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(inArray(users.id, [actorId, studentId]), isNull(users.deleted_at)),
      )
      .orderBy(users.id)
      .for('update');
    return accounts.map(({ id }) => id);
  }

  private async lockEnrollmentRoles(
    tx: Transaction,
    actorId: string,
    lockedIds: string[],
  ) {
    if (!lockedIds.includes(actorId)) {
      return [];
    }

    // FOR UPDATE на аккаунтах блокирует добавление ролей по FK.
    // FOR SHARE защищает существующие роли от снятия и изменения.
    const roles = await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(
        and(
          inArray(users_roles.user_id, lockedIds),
          activeRoleCondition(),
          noLoginBlockCondition(actorId),
        ),
      )
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');

    return roles
      .filter(({ user_id }) => user_id === actorId)
      .map(({ role }) => role);
  }

  private async findStudentWithEnrollmentConflict(
    tx: Transaction,
    studentId: string,
    academicYearId: number,
    startDate: string,
    yearEndDate: string,
  ) {
    const [student] = await tx
      .select({
        hasConflict: enrollmentConflictCondition(
          studentId,
          academicYearId,
          startDate,
          yearEndDate,
        ),
      })
      .from(users)
      .where(and(eq(users.id, studentId), activeStudentCondition()));
    return student;
  }
}
