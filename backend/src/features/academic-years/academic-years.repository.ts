import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import { academic_years } from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';

const yearFields = {
  id: academic_years.id,
  start_year: academic_years.start_year,
  status: academic_years.status,
};

@Injectable()
export class AcademicYearsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findById(id: number) {
    const rows = await this.db
      .select(yearFields)
      .from(academic_years)
      .where(eq(academic_years.id, id));
    return rows.at(0);
  }

  async findCurrentAndDraftYears() {
    return this.db
      .select(yearFields)
      .from(academic_years)
      .where(inArray(academic_years.status, ['current', 'draft']));
  }

  async findCurrentYear() {
    const rows = await this.db
      .select({ start_year: academic_years.start_year })
      .from(academic_years)
      .where(eq(academic_years.status, 'current'));
    return rows.at(0);
  }

  async createCurrentAndDraftYears(startYear: number) {
    return this.db
      .insert(academic_years)
      .values([
        { start_year: startYear, status: 'current' },
        { start_year: startYear + 1, status: 'draft' },
      ])
      .returning({ start_year: academic_years.start_year });
  }

  async startNextYear(currentYearId: number) {
    return this.db.transaction(async (tx) => {
      const years = await tx
        .select(yearFields)
        .from(academic_years)
        .where(inArray(academic_years.status, ['current', 'draft']))
        .orderBy(academic_years.id)
        .for('update');

      const current = years.find((year) => year.status === 'current');
      if (current?.id !== currentYearId) {
        return 'not-current' as const;
      }
      const next = years.find((year) => year.status === 'draft');
      if (next === undefined || next.start_year !== current.start_year + 1) {
        return 'invalid-draft' as const;
      }

      await this.updateYearStatus(tx, current.id, 'closed');
      await this.updateYearStatus(tx, next.id, 'current');
      const [draft] = await tx
        .insert(academic_years)
        .values({ start_year: next.start_year + 1, status: 'draft' })
        .returning({
          id: academic_years.id,
          start_year: academic_years.start_year,
        });

      return { current: { id: next.id, start_year: next.start_year }, draft };
    });
  }

  private async updateYearStatus(
    tx: Transaction,
    id: number,
    status: 'closed' | 'current',
  ) {
    await tx
      .update(academic_years)
      .set({ status })
      .where(eq(academic_years.id, id));
  }
}
