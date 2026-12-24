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
  class_subjects,
  subjectNameOrder,
  subjects,
  users,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

@Injectable()
export class ClassSubjectsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByClassId(classId: string) {
    return this.findClassSubjectRows()
      .where(
        and(
          eq(class_subjects.class_id, classId),
          isNull(class_subjects.deleted_at),
        ),
      )
      .orderBy(asc(subjectNameOrder), asc(class_subjects.id));
  }

  async findActiveById(classId: string, id: number) {
    const rows = await this.db
      .select({ id: class_subjects.id })
      .from(class_subjects)
      .where(this.activeClassSubject(classId, id));

    return rows.at(0);
  }

  async create(
    academicYearId: number,
    data: {
      class_id: string;
      subject_id: number;
      teacher_id: string | null;
      lessons_per_week: number;
    },
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, academicYearId);
      if (yearError !== undefined) {
        return yearError;
      }
      // Вставка ссылается на предмет по FK. Берём эту блокировку до пользователей,
      // в том же порядке, что при удалении и копировании предметов.
      const [subject] = await tx
        .select({ id: subjects.id })
        .from(subjects)
        .where(eq(subjects.id, data.subject_id))
        .for('key share');
      const assignmentError = await this.checkAssignmentAccess(
        tx,
        actorId,
        data.teacher_id,
      );
      if (assignmentError !== undefined) {
        return assignmentError;
      }

      if (subject === undefined) {
        return 'subject-not-found' as const;
      }

      const [created] = await tx
        .insert(class_subjects)
        .values(data)
        .onConflictDoUpdate({
          target: [class_subjects.class_id, class_subjects.subject_id],
          set: {
            deleted_at: null,
            lessons_per_week: data.lessons_per_week,
            teacher_id: data.teacher_id,
          },
          setWhere: isNotNull(class_subjects.deleted_at),
        })
        .returning({ id: class_subjects.id });

      if (created === undefined) {
        return 'already-exists' as const;
      }

      return this.findClassSubjectById(tx, created.id);
    });
  }

  async update(
    academicYearId: number,
    classId: string,
    id: number,
    data: { lessons_per_week?: number; teacher_id?: string | null },
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, academicYearId);
      if (yearError !== undefined) {
        return yearError;
      }
      const assignmentError = await this.checkAssignmentAccess(
        tx,
        actorId,
        data.teacher_id,
      );
      if (assignmentError !== undefined) {
        return assignmentError;
      }

      const updated = await tx
        .update(class_subjects)
        .set(data)
        .where(this.activeClassSubject(classId, id))
        .returning({ id: class_subjects.id });

      if (updated.length === 0) {
        return undefined;
      }

      return this.findClassSubjectById(tx, id);
    });
  }

  async delete(
    academicYearId: number,
    classId: string,
    id: number,
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, academicYearId);
      if (yearError !== undefined) {
        return yearError;
      }
      const assignmentError = await this.checkAssignmentAccess(
        tx,
        actorId,
        undefined,
      );
      if (assignmentError === 'forbidden') {
        return assignmentError;
      }

      const rows = await tx
        .update(class_subjects)
        .set({ deleted_at: sql`now()` })
        .where(this.activeClassSubject(classId, id))
        .returning({ id: class_subjects.id });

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

  private async lockYearForWrite(
    tx: Transaction,
    academicYearId: number,
  ): Promise<'year-not-found' | 'year-closed' | undefined> {
    const [year] = await tx
      .select({ status: academic_years.status })
      .from(academic_years)
      .where(eq(academic_years.id, academicYearId))
      .for('share');

    if (year === undefined) {
      return 'year-not-found';
    }
    if (year.status === 'closed') {
      return 'year-closed';
    }
  }

  private activeClassSubject(classId: string, id: number) {
    return and(
      eq(class_subjects.id, id),
      eq(class_subjects.class_id, classId),
      isNull(class_subjects.deleted_at),
    );
  }

  private findClassSubjectRows(tx?: Transaction) {
    const db = tx ?? this.db;
    return db
      .select({
        id: class_subjects.id,
        class_id: class_subjects.class_id,
        lessons_per_week: class_subjects.lessons_per_week,
        subject: {
          id: subjects.id,
          name: subjects.name,
        },
        teacher: {
          id: users.id,
          last_name: users.last_name,
          name: users.name,
          middle_name: users.middle_name,
        },
      })
      .from(class_subjects)
      .innerJoin(subjects, eq(class_subjects.subject_id, subjects.id))
      .leftJoin(users, eq(class_subjects.teacher_id, users.id));
  }

  private async findClassSubjectById(tx: Transaction, id: number) {
    const [row] = await this.findClassSubjectRows(tx).where(
      eq(class_subjects.id, id),
    );

    return row;
  }
}
