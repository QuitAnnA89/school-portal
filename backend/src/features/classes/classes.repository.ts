import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
  users,
  type NewSchoolClass,
  type SchoolClass,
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

  async findById(
    id: string,
  ): Promise<Pick<SchoolClass, 'id' | 'academic_year_id'> | undefined> {
    const rows = await this.db
      .select({
        id: classes.id,
        academic_year_id: classes.academic_year_id,
      })
      .from(classes)
      .where(eq(classes.id, id));

    return rows.at(0);
  }

  async findWithYearById(id: string) {
    const rows = await this.db
      .select({
        academic_year_id: classes.academic_year_id,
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
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, data.academic_year_id))
        .for('share');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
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
}
