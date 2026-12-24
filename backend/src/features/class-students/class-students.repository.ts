import {
  activeStudentCondition,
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
import {
  and,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
} from 'drizzle-orm';
import { CLASS_STUDENT_EDITORS } from './class-student-editors.js';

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
    academicYearId: number,
    yearEndDate: string,
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .innerJoin(classes, eq(classes.academic_year_id, academic_years.id))
        .where(
          and(
            eq(academic_years.id, academicYearId),
            eq(classes.id, data.class_id),
          ),
        )
        .for('share', { of: [academic_years, classes] });
      if (year === undefined) {
        return 'class-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const accountError = await this.lockAccountsForEnrollment(
        tx,
        actorId,
        data.student_id,
      );
      if (accountError !== undefined) {
        return accountError;
      }

      const student = await this.findStudentWithEnrollmentConflict(
        tx,
        data.student_id,
        academicYearId,
        data.start_date,
        yearEndDate,
      );
      if (student === undefined) {
        return 'student-not-found' as const;
      }
      if (student.hasConflict) {
        return 'already-enrolled' as const;
      }

      const [created] = await tx.insert(class_students).values(data).returning({
        id: class_students.id,
        class_id: class_students.class_id,
        student_id: class_students.student_id,
        start_date: class_students.start_date,
        end_date: class_students.end_date,
      });
      return created;
    });
  }

  private async lockAccountsForEnrollment(
    tx: Transaction,
    actorId: string,
    studentId: string,
  ) {
    // Блокировка ученика сериализует зачисление, в том числе в разные годы.
    const accounts = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(inArray(users.id, [actorId, studentId]), isNull(users.deleted_at)),
      )
      .orderBy(users.id)
      .for('update');
    const lockedIds = accounts.map(({ id }) => id);
    if (!lockedIds.includes(actorId)) {
      return 'forbidden' as const;
    }

    // FOR UPDATE на аккаунтах блокирует добавление ролей по FK.
    // FOR SHARE защищает существующие роли от снятия и изменения.
    const roles = await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(inArray(users_roles.user_id, lockedIds))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');

    const canEnroll = roles.some(
      ({ user_id, role }) =>
        user_id === actorId &&
        CLASS_STUDENT_EDITORS.some((allowed) => allowed === role),
    );
    if (!canEnroll) {
      return 'forbidden' as const;
    }
    if (!lockedIds.includes(studentId)) {
      return 'student-not-found' as const;
    }
  }

  private async findStudentWithEnrollmentConflict(
    tx: Transaction,
    studentId: string,
    academicYearId: number,
    startDate: string,
    yearEndDate: string,
  ) {
    const conflictingEnrollments = tx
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
          ),
        ),
      );

    const [student] = await tx
      .select({ hasConflict: exists(conflictingEnrollments) })
      .from(users)
      .where(and(eq(users.id, studentId), activeStudentCondition()));
    return student;
  }
}
