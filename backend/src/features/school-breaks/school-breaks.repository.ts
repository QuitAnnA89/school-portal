import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  academic_years,
  school_breaks,
  terms,
  type NewSchoolBreak,
  type SchoolBreak,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lte, ne, notExists } from 'drizzle-orm';

@Injectable()
export class SchoolBreaksRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findSchoolBreaksByAcademicYearId(academicYearId: number) {
    return this.db
      .select(this.getSchoolBreakFields())
      .from(school_breaks)
      .where(eq(school_breaks.academic_year_id, academicYearId))
      .orderBy(asc(school_breaks.start_date), asc(school_breaks.id));
  }

  async findYearByBreakId(id: number) {
    const [year] = await this.db
      .select({
        id: academic_years.id,
        start_year: academic_years.start_year,
        status: academic_years.status,
      })
      .from(school_breaks)
      .innerJoin(
        academic_years,
        eq(academic_years.id, school_breaks.academic_year_id),
      )
      .where(eq(school_breaks.id, id));

    return year;
  }

  async createSchoolBreak(
    data: Pick<
      NewSchoolBreak,
      'academic_year_id' | 'type' | 'name' | 'start_date' | 'end_date'
    >,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, data.academic_year_id))
        .for('update');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const [overlap] = await tx
        .select({ id: school_breaks.id })
        .from(school_breaks)
        .where(
          and(
            eq(school_breaks.academic_year_id, data.academic_year_id),
            lte(school_breaks.start_date, data.end_date),
            gte(school_breaks.end_date, data.start_date),
          ),
        )
        .limit(1);
      if (overlap !== undefined) {
        return 'overlap' as const;
      }

      const [created] = await tx
        .insert(school_breaks)
        .values(data)
        .returning(this.getSchoolBreakFields());
      return created;
    });
  }

  async updateSchoolBreak(
    id: number,
    academicYearId: number,
    data: Partial<
      Pick<SchoolBreak, 'type' | 'name' | 'start_date' | 'end_date'>
    >,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, academicYearId))
        .for('update');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const target = and(
        eq(school_breaks.id, id),
        eq(school_breaks.academic_year_id, academicYearId),
      );
      if (data.start_date !== undefined && data.end_date !== undefined) {
        const [overlap] = await tx
          .select({ id: school_breaks.id })
          .from(school_breaks)
          .where(
            and(
              eq(school_breaks.academic_year_id, academicYearId),
              ne(school_breaks.id, id),
              lte(school_breaks.start_date, data.end_date),
              gte(school_breaks.end_date, data.start_date),
            ),
          )
          .limit(1);
        if (overlap !== undefined) {
          // Пока ждали блокировку года, редактируемый период могли удалить.
          const [current] = await tx
            .select({ id: school_breaks.id })
            .from(school_breaks)
            .where(target);
          if (current === undefined) {
            return undefined;
          }
          return 'overlap' as const;
        }
      }

      const [updated] = await tx
        .update(school_breaks)
        .set(data)
        .where(target)
        .returning(this.getSchoolBreakFields());
      return updated;
    });
  }

  async deleteSchoolBreak(id: number, academicYearId: number) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, academicYearId))
        .for('update');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status === 'closed') {
        return 'year-closed' as const;
      }

      const [deleted] = await tx
        .delete(school_breaks)
        .where(
          and(
            eq(school_breaks.id, id),
            eq(school_breaks.academic_year_id, academicYearId),
          ),
        )
        .returning({ id: school_breaks.id });
      return deleted;
    });
  }

  async findTermWithoutBreak(academicYearId: number, date: string) {
    const [term] = await this.db
      .select({ id: terms.id })
      .from(terms)
      .where(
        and(
          eq(terms.academic_year_id, academicYearId),
          lte(terms.start_date, date),
          gte(terms.end_date, date),
          notExists(
            this.db
              .select({ id: school_breaks.id })
              .from(school_breaks)
              .where(
                and(
                  eq(school_breaks.academic_year_id, academicYearId),
                  lte(school_breaks.start_date, date),
                  gte(school_breaks.end_date, date),
                ),
              ),
          ),
        ),
      )
      .limit(1);

    return term;
  }

  private getSchoolBreakFields() {
    return {
      id: school_breaks.id,
      academic_year_id: school_breaks.academic_year_id,
      type: school_breaks.type,
      name: school_breaks.name,
      start_date: school_breaks.start_date,
      end_date: school_breaks.end_date,
    };
  }
}
