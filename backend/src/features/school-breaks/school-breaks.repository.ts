import {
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
  school_breaks,
  terms,
  type NewSchoolBreak,
  type SchoolBreak,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lte, ne } from 'drizzle-orm';
import { termWithoutBreakCondition } from './utils/index.js';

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
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, data.academic_year_id);
      if (yearError !== undefined) {
        return yearError;
      }

      if (!(await this.hasActorWriteAccess(tx, actorId))) {
        return 'forbidden' as const;
      }

      const overlap = await this.findOverlappingBreak(
        tx,
        data.academic_year_id,
        data.start_date,
        data.end_date,
      );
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
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, academicYearId);
      if (yearError !== undefined) {
        return this.findBreakWriteError(tx, id, academicYearId, yearError);
      }

      if (!(await this.hasActorWriteAccess(tx, actorId))) {
        return 'forbidden' as const;
      }

      if (data.start_date !== undefined && data.end_date !== undefined) {
        const overlap = await this.findOverlappingBreak(
          tx,
          academicYearId,
          data.start_date,
          data.end_date,
          id,
        );
        if (overlap !== undefined) {
          return this.findBreakWriteError(tx, id, academicYearId, 'overlap');
        }
      }

      const [updated] = await tx
        .update(school_breaks)
        .set(data)
        .where(this.schoolBreakTarget(id, academicYearId))
        .returning(this.getSchoolBreakFields());
      return updated;
    });
  }

  async deleteSchoolBreak(id: number, academicYearId: number, actorId: string) {
    return this.db.transaction(async (tx) => {
      const yearError = await this.lockYearForWrite(tx, academicYearId);
      if (yearError !== undefined) {
        return this.findBreakWriteError(tx, id, academicYearId, yearError);
      }

      if (!(await this.hasActorWriteAccess(tx, actorId))) {
        return 'forbidden' as const;
      }

      const [deleted] = await tx
        .delete(school_breaks)
        .where(this.schoolBreakTarget(id, academicYearId))
        .returning({ id: school_breaks.id });
      return deleted;
    });
  }

  async findTermWithoutBreak(academicYearId: number, date: string) {
    const [term] = await this.db
      .select({ id: terms.id })
      .from(terms)
      .where(termWithoutBreakCondition(academicYearId, date))
      .limit(1);

    return term;
  }

  private async hasActorWriteAccess(tx: Transaction, actorId: string) {
    await tx.execute(userRowsForLock([actorId]));
    const roles = await tx.execute(schoolWriteRolesForShare(actorId));
    return roles.rows.length > 0;
  }

  private schoolBreakTarget(id: number, academicYearId: number) {
    return and(
      eq(school_breaks.id, id),
      eq(school_breaks.academic_year_id, academicYearId),
    );
  }

  private async findBreakWriteError<
    Reason extends 'year-not-found' | 'year-closed' | 'overlap',
  >(tx: Transaction, id: number, academicYearId: number, reason: Reason) {
    if (reason === 'year-not-found') {
      return reason;
    }

    // Пока запрос ждал блокировку года, другой запрос мог удалить период.
    const [current] = await tx
      .select({ id: school_breaks.id })
      .from(school_breaks)
      .where(this.schoolBreakTarget(id, academicYearId));

    return current === undefined ? undefined : reason;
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

  private async lockYearForWrite(
    tx: Transaction,
    academicYearId: number,
  ): Promise<'year-not-found' | 'year-closed' | undefined> {
    const [year] = await tx
      .select({ status: academic_years.status })
      .from(academic_years)
      .where(eq(academic_years.id, academicYearId))
      .for('update');

    if (year === undefined) {
      return 'year-not-found';
    }
    if (year.status === 'closed') {
      return 'year-closed';
    }
  }

  private async findOverlappingBreak(
    tx: Transaction,
    academicYearId: number,
    startDate: string,
    endDate: string,
    excludeId?: number,
  ) {
    const [overlap] = await tx
      .select({ id: school_breaks.id })
      .from(school_breaks)
      .where(
        and(
          eq(school_breaks.academic_year_id, academicYearId),
          excludeId === undefined ? undefined : ne(school_breaks.id, excludeId),
          lte(school_breaks.start_date, endDate),
          gte(school_breaks.end_date, startDate),
        ),
      )
      .limit(1);

    return overlap;
  }
}
