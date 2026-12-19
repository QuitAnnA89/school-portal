import { DB, type Database } from '@/infrastructure/db/db.module.js';
import {
  academic_years,
  class_subjects,
  subjects,
  users,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

const rowFields = {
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
};

@Injectable()
export class ClassSubjectsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByClassId(classId: string) {
    return this.db
      .select(rowFields)
      .from(class_subjects)
      .innerJoin(subjects, eq(class_subjects.subject_id, subjects.id))
      .leftJoin(users, eq(class_subjects.teacher_id, users.id))
      .where(
        and(
          eq(class_subjects.class_id, classId),
          isNull(class_subjects.deleted_at),
        ),
      )
      .orderBy(asc(sql`lower(${subjects.name})`), asc(class_subjects.id));
  }

  async findActiveById(classId: string, id: number) {
    const rows = await this.db
      .select({ id: class_subjects.id })
      .from(class_subjects)
      .where(
        and(
          eq(class_subjects.id, id),
          eq(class_subjects.class_id, classId),
          isNull(class_subjects.deleted_at),
        ),
      );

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
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, academicYearId))
        .for('share');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const [existing] = await tx
        .select({
          id: class_subjects.id,
          deleted_at: class_subjects.deleted_at,
        })
        .from(class_subjects)
        .where(
          and(
            eq(class_subjects.class_id, data.class_id),
            eq(class_subjects.subject_id, data.subject_id),
          ),
        )
        .for('update');

      if (existing !== undefined) {
        if (existing.deleted_at === null) {
          return 'already-exists' as const;
        }

        await tx
          .update(class_subjects)
          .set({
            deleted_at: null,
            lessons_per_week: data.lessons_per_week,
            teacher_id: data.teacher_id,
          })
          .where(eq(class_subjects.id, existing.id));
      } else {
        await tx.insert(class_subjects).values(data);
      }

      const [row] = await tx
        .select(rowFields)
        .from(class_subjects)
        .innerJoin(subjects, eq(class_subjects.subject_id, subjects.id))
        .leftJoin(users, eq(class_subjects.teacher_id, users.id))
        .where(
          and(
            eq(class_subjects.class_id, data.class_id),
            eq(class_subjects.subject_id, data.subject_id),
          ),
        );

      return row;
    });
  }

  async update(
    academicYearId: number,
    classId: string,
    id: number,
    data: { lessons_per_week?: number; teacher_id?: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, academicYearId))
        .for('share');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const updated = await tx
        .update(class_subjects)
        .set(data)
        .where(
          and(
            eq(class_subjects.id, id),
            eq(class_subjects.class_id, classId),
            isNull(class_subjects.deleted_at),
          ),
        )
        .returning({ id: class_subjects.id });

      if (updated.length === 0) {
        return undefined;
      }

      const [row] = await tx
        .select(rowFields)
        .from(class_subjects)
        .innerJoin(subjects, eq(class_subjects.subject_id, subjects.id))
        .leftJoin(users, eq(class_subjects.teacher_id, users.id))
        .where(eq(class_subjects.id, id));

      return row;
    });
  }

  async delete(academicYearId: number, classId: string, id: number) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, academicYearId))
        .for('share');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const rows = await tx
        .update(class_subjects)
        .set({ deleted_at: sql`now()` })
        .where(
          and(
            eq(class_subjects.id, id),
            eq(class_subjects.class_id, classId),
            isNull(class_subjects.deleted_at),
          ),
        )
        .returning({ id: class_subjects.id });

      return rows.at(0);
    });
  }
}
