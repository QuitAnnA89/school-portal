import {
  getClassAssignmentError,
  schoolWriteRolesForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
  users,
  type NewSchoolClass,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';

@Injectable()
export class ClassesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByAcademicYearId(academicYearId: number) {
    return this.db
      .select({
        id: classes.id,
        class_number: classes.class_number,
        academic_year_id: classes.academic_year_id,
        homeroom_teacher: {
          id: users.id,
          last_name: users.last_name,
          name: users.name,
          middle_name: users.middle_name,
        },
      })
      .from(classes)
      .leftJoin(users, eq(classes.homeroom_teacher_id, users.id))
      .where(eq(classes.academic_year_id, academicYearId))
      .orderBy(asc(classes.class_number));
  }

  async findWithYearById(id: string) {
    const rows = await this.db
      .select({
        academic_year_id: classes.academic_year_id,
        start_year: academic_years.start_year,
        year_status: academic_years.status,
      })
      .from(classes)
      .leftJoin(academic_years, eq(classes.academic_year_id, academic_years.id))
      .where(eq(classes.id, id));

    return rows.at(0);
  }

  async create(
    data: Pick<
      NewSchoolClass,
      'class_number' | 'academic_year_id' | 'homeroom_teacher_id'
    >,
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const year = await this.lockWritableYear(tx, data.academic_year_id);
      if (typeof year === 'string') {
        return year;
      }
      if (data.class_number > year.max_class_number) {
        return 'class-above-limit' as const;
      }
      const assignmentError = await this.checkAssignmentAccess(
        tx,
        actorId,
        data.homeroom_teacher_id,
      );
      if (assignmentError !== undefined) {
        return assignmentError;
      }

      const [created] = await tx.insert(classes).values(data).returning({
        id: classes.id,
        class_number: classes.class_number,
        academic_year_id: classes.academic_year_id,
      });

      return created;
    });
  }

  async updateHomeroomTeacher(
    id: string,
    academicYearId: number,
    homeroomTeacherId: string | null,
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const year = await this.lockWritableYear(tx, academicYearId);
      if (typeof year === 'string') {
        return year;
      }
      const assignmentError = await this.checkAssignmentAccess(
        tx,
        actorId,
        homeroomTeacherId,
      );
      if (assignmentError !== undefined) {
        return assignmentError;
      }

      const rows = await tx
        .update(classes)
        .set({ homeroom_teacher_id: homeroomTeacherId })
        .where(
          and(eq(classes.id, id), eq(classes.academic_year_id, academicYearId)),
        )
        .returning({
          id: classes.id,
          class_number: classes.class_number,
          academic_year_id: classes.academic_year_id,
        });

      return rows.at(0);
    });
  }

  private async checkAssignmentAccess(
    tx: Transaction,
    actorId: string,
    teacherId: string | null | undefined,
  ) {
    const teacherIds = teacherId == null ? [] : [teacherId];
    await tx.execute(userRowsForLock([actorId, ...teacherIds]));
    const rows = await tx
      .select()
      .from(
        schoolWriteRolesForShare(actorId, { teacherIds }).as(
          'assignment_roles',
        ),
      );
    return getClassAssignmentError(rows, teacherId);
  }

  private async lockWritableYear(tx: Transaction, academicYearId: number) {
    const [year] = await tx
      .select({
        status: academic_years.status,
        max_class_number: academic_years.max_class_number,
      })
      .from(academic_years)
      .where(eq(academic_years.id, academicYearId))
      .for('share');

    if (year === undefined) {
      return 'year-not-found' as const;
    }
    if (year.status === 'closed') {
      return 'year-closed' as const;
    }
    return year;
  }
}
