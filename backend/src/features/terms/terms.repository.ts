import { DB, type Database } from '@/infrastructure/db/db.module.js';
import {
  academic_years,
  terms,
  type NewTerm,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';

@Injectable()
export class TermsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByAcademicYearId(academicYearId: number) {
    return this.db
      .select({
        id: terms.id,
        academic_year_id: terms.academic_year_id,
        number: terms.number,
        start_date: terms.start_date,
        end_date: terms.end_date,
      })
      .from(terms)
      .where(eq(terms.academic_year_id, academicYearId))
      .orderBy(asc(terms.number));
  }

  async save(
    academicYearId: number,
    rows: Pick<NewTerm, 'number' | 'start_date' | 'end_date'>[],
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

      const saved = await tx
        .insert(terms)
        .values(
          rows.map((row) => ({
            academic_year_id: academicYearId,
            number: row.number,
            start_date: row.start_date,
            end_date: row.end_date,
          })),
        )
        .onConflictDoUpdate({
          target: [terms.academic_year_id, terms.number],
          set: {
            start_date: sql`excluded.start_date`,
            end_date: sql`excluded.end_date`,
          },
        })
        .returning({
          id: terms.id,
          academic_year_id: terms.academic_year_id,
          number: terms.number,
          start_date: terms.start_date,
          end_date: terms.end_date,
        });

      return saved.sort((a, b) => a.number - b.number);
    });
  }
}
