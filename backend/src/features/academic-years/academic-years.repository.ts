import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
  MAX_ACADEMIC_START_YEAR,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';

@Injectable()
export class AcademicYearsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findById(id: number) {
    const rows = await this.db
      .select({
        id: academic_years.id,
        start_year: academic_years.start_year,
        status: academic_years.status,
      })
      .from(academic_years)
      .where(eq(academic_years.id, id));
    return rows.at(0);
  }

  async findCurrentAndDraftYears() {
    return this.findCurrentAndDraftRows();
  }

  async findCurrentYear() {
    const rows = await this.db
      .select(this.getYearFields())
      .from(academic_years)
      .where(eq(academic_years.status, 'current'));
    return rows.at(0);
  }

  async findClosedYears() {
    return this.db
      .select(this.getYearFields())
      .from(academic_years)
      .where(eq(academic_years.status, 'closed'))
      .orderBy(desc(academic_years.start_year));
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
      const years = await this.findCurrentAndDraftRows(tx)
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
      const draftStartYear = next.start_year + 1;
      if (draftStartYear > MAX_ACADEMIC_START_YEAR) {
        return 'year-limit-reached' as const;
      }

      await this.updateYearStatus(tx, current.id, 'closed');
      await this.updateYearStatus(tx, next.id, 'current');
      const [draft] = await tx
        .insert(academic_years)
        .values({
          start_year: draftStartYear,
          status: 'draft',
          max_class_number: next.max_class_number,
        })
        .returning(this.getYearFields());

      return {
        current: {
          id: next.id,
          start_year: next.start_year,
          max_class_number: next.max_class_number,
        },
        draft,
      };
    });
  }

  async updateMaxClassNumber(id: number, maxClassNumber: number) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(eq(academic_years.id, id))
        .for('update');

      if (year === undefined) {
        return 'year-not-found' as const;
      }
      if (year.status !== 'draft') {
        return 'year-not-draft' as const;
      }

      const [classAboveLimit] = await tx
        .select({ id: classes.id })
        .from(classes)
        .where(
          and(
            eq(classes.academic_year_id, id),
            gt(classes.class_number, maxClassNumber),
          ),
        )
        .limit(1);

      if (classAboveLimit !== undefined) {
        return 'class-above-limit' as const;
      }

      const [updated] = await tx
        .update(academic_years)
        .set({ max_class_number: maxClassNumber })
        .where(eq(academic_years.id, id))
        .returning(this.getYearFields());

      return updated;
    });
  }

  private getYearFields() {
    return {
      id: academic_years.id,
      start_year: academic_years.start_year,
      max_class_number: academic_years.max_class_number,
    };
  }

  private findCurrentAndDraftRows(tx?: Transaction) {
    const db = tx ?? this.db;
    return db
      .select({ ...this.getYearFields(), status: academic_years.status })
      .from(academic_years)
      .where(inArray(academic_years.status, ['current', 'draft']));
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
