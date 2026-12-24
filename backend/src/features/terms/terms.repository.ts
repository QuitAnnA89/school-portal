import {
  schoolWriteRolesForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  academic_years,
  terms,
  type NewTerm,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { termDateUpdate } from './term-write.js';

@Injectable()
export class TermsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByAcademicYearId(academicYearId: number) {
    return this.db
      .select(this.getTermFields())
      .from(terms)
      .where(eq(terms.academic_year_id, academicYearId))
      .orderBy(asc(terms.number));
  }

  async save(
    academicYearId: number,
    rows: Pick<NewTerm, 'number' | 'start_date' | 'end_date'>[],
    actorId: string,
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

      await tx.execute(userRowsForLock([actorId]));
      const roles = await tx.execute(schoolWriteRolesForShare(actorId));
      if (roles.rows.length === 0) {
        return 'forbidden' as const;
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
        .onConflictDoUpdate(termDateUpdate)
        .returning(this.getTermFields());

      return saved.sort((a, b) => a.number - b.number);
    });
  }

  private getTermFields() {
    return {
      id: terms.id,
      academic_year_id: terms.academic_year_id,
      number: terms.number,
      start_date: terms.start_date,
      end_date: terms.end_date,
    };
  }
}
