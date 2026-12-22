import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  bell_blocks,
  bell_schedules,
  classes,
  type NewBellBlock,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { BellDayWrite } from './interfaces/index.js';
import { bellScheduleKey } from './utils/index.js';

@Injectable()
export class BellTimesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findSchedules(
    academicYearId: number,
    classIds?: string[],
    date?: string,
  ) {
    const scope = this.classScope(academicYearId, classIds);
    if (date === undefined) {
      return this.findScheduleRows(scope);
    }

    const effectiveIds = this.db
      .selectDistinctOn([bell_schedules.class_id], { id: bell_schedules.id })
      .from(bell_schedules)
      .innerJoin(classes, eq(classes.id, bell_schedules.class_id))
      .where(
        and(
          scope,
          sql`${bell_schedules.weekday} = (enum_range(NULL::weekdays))[EXTRACT(ISODOW FROM ${date}::date)::integer]`,
          lte(bell_schedules.effective_from, date),
          or(
            eq(bell_schedules.one_off, false),
            eq(bell_schedules.effective_from, date),
          ),
        ),
      )
      .orderBy(
        asc(bell_schedules.class_id),
        desc(bell_schedules.one_off),
        desc(bell_schedules.effective_from),
      );

    return this.findScheduleRows(inArray(bell_schedules.id, effectiveIds));
  }

  async findScheduleById(id: number) {
    return this.findScheduleRows(eq(bell_schedules.id, id));
  }

  async findTargetClasses(academicYearId: number, classIds: string[]) {
    return this.db
      .select({ id: classes.id })
      .from(classes)
      .where(this.classScope(academicYearId, classIds))
      .orderBy(asc(classes.class_number));
  }

  async saveSchedules(academicYearId: number, days: BellDayWrite[]) {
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

      const classIds = [...new Set(days.map((day) => day.class_id))];
      const existingClasses = await tx
        .select({ id: classes.id })
        .from(classes)
        .where(this.classScope(academicYearId, classIds))
        .for('share');
      if (existingClasses.length !== classIds.length) {
        return 'class-not-found' as const;
      }

      const schedules = await this.upsertSchedules(tx, days);
      const scheduleIds = schedules.map(({ id }) => id);
      const blocks = this.assignScheduleIds(days, schedules);

      await tx
        .delete(bell_blocks)
        .where(inArray(bell_blocks.schedule_id, scheduleIds));
      await tx.insert(bell_blocks).values(blocks);

      return this.findScheduleRows(inArray(bell_schedules.id, scheduleIds), tx);
    });
  }

  async deleteBellSchedule(id: number) {
    return this.db.transaction(async (tx) => {
      const target = eq(bell_schedules.id, id);
      const [year] = await tx
        .select({ status: academic_years.status })
        .from(bell_schedules)
        .innerJoin(classes, eq(classes.id, bell_schedules.class_id))
        .innerJoin(
          academic_years,
          eq(academic_years.id, classes.academic_year_id),
        )
        .where(target)
        .for('update', { of: academic_years });

      if (year === undefined) {
        return 'not-found' as const;
      }
      if (year.status === 'closed') {
        const [schedule] = await tx
          .select({ id: bell_schedules.id })
          .from(bell_schedules)
          .where(target);

        return schedule === undefined
          ? ('not-found' as const)
          : ('year-closed' as const);
      }

      const [deleted] = await tx
        .delete(bell_schedules)
        .where(target)
        .returning({ id: bell_schedules.id });

      return deleted === undefined
        ? ('not-found' as const)
        : ('deleted' as const);
    });
  }

  private classScope(academicYearId: number, classIds?: string[]) {
    return and(
      eq(classes.academic_year_id, academicYearId),
      classIds === undefined ? undefined : inArray(classes.id, classIds),
    );
  }

  private findScheduleRows(condition: SQL | undefined, tx?: Transaction) {
    const db = tx ?? this.db;
    return db
      .select({
        id: bell_schedules.id,
        class_id: bell_schedules.class_id,
        weekday: bell_schedules.weekday,
        effective_from: bell_schedules.effective_from,
        one_off: bell_schedules.one_off,
        position: bell_blocks.position,
        type: bell_blocks.type,
        start_time: bell_blocks.start_time,
        end_time: bell_blocks.end_time,
      })
      .from(bell_schedules)
      .innerJoin(classes, eq(classes.id, bell_schedules.class_id))
      .innerJoin(bell_blocks, eq(bell_blocks.schedule_id, bell_schedules.id))
      .where(condition)
      .orderBy(
        asc(classes.class_number),
        asc(bell_schedules.weekday),
        asc(bell_schedules.effective_from),
        asc(bell_schedules.one_off),
        asc(bell_blocks.position),
      );
  }

  private upsertSchedules(tx: Transaction, days: BellDayWrite[]) {
    return tx
      .insert(bell_schedules)
      .values(
        days.map(({ class_id, weekday, effective_from, one_off }) => ({
          class_id,
          weekday,
          effective_from,
          one_off,
        })),
      )
      .onConflictDoUpdate({
        target: [
          bell_schedules.class_id,
          bell_schedules.weekday,
          bell_schedules.effective_from,
          bell_schedules.one_off,
        ],
        set: { updated_at: sql`statement_timestamp()` },
      })
      .returning({
        id: bell_schedules.id,
        class_id: bell_schedules.class_id,
        weekday: bell_schedules.weekday,
        effective_from: bell_schedules.effective_from,
        one_off: bell_schedules.one_off,
      });
  }

  private assignScheduleIds(
    days: BellDayWrite[],
    schedules: (Omit<BellDayWrite, 'blocks'> & { id: number })[],
  ): NewBellBlock[] {
    const idsByKey = new Map(
      schedules.map((schedule) => [bellScheduleKey(schedule), schedule.id]),
    );

    return days.flatMap(({ blocks, ...day }) => {
      const scheduleId = idsByKey.get(bellScheduleKey(day));
      if (scheduleId === undefined) {
        throw new Error(
          'Не удалось сопоставить сохранённое расписание звонков с запросом',
        );
      }

      return blocks.map((block, index) => ({
        ...block,
        schedule_id: scheduleId,
        position: index + 1,
      }));
    });
  }
}
