import {
  schoolWriteRolesForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import { termWithoutBreakCondition } from '@/features/school-breaks/utils/index.js';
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
  terms,
  type Weekday,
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
import {
  bellScheduleFields,
  bellScheduleUpdate,
} from './bell-schedule-write.js';
import type { BellDayWrite } from './interfaces/index.js';
import { assignScheduleIds, toBellScheduleRow } from './utils/index.js';

@Injectable()
export class BellTimesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findSchedules(academicYearId: number, classIds?: string[]) {
    return this.findScheduleRows(this.classScope(academicYearId, classIds));
  }

  async findSchedulesForDate(
    academicYearId: number,
    date: string,
    weekday: Weekday,
    classIds?: string[],
  ) {
    const schoolDay = this.db
      .select({ id: terms.id })
      .from(terms)
      .where(termWithoutBreakCondition(academicYearId, date))
      .limit(1)
      .as('school_day');

    const effective = this.db
      .selectDistinctOn([bell_schedules.class_id], {
        ...bellScheduleFields,
        class_number: classes.class_number,
      })
      .from(bell_schedules)
      .innerJoin(classes, eq(classes.id, bell_schedules.class_id))
      .where(
        and(
          this.classScope(academicYearId, classIds),
          eq(bell_schedules.weekday, weekday),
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
      )
      .as('effective_schedules');

    const blocks = this.db
      .select(this.getBellBlockFields())
      .from(bell_blocks)
      .where(eq(bell_blocks.schedule_id, effective.id))
      .orderBy(asc(bell_blocks.position))
      .as('effective_blocks');

    const rows = await this.db
      .select({
        schedule: {
          id: effective.id,
          class_id: effective.class_id,
          weekday: effective.weekday,
          effective_from: effective.effective_from,
          one_off: effective.one_off,
        },
        block: {
          position: blocks.position,
          type: blocks.type,
          start_time: blocks.start_time,
          end_time: blocks.end_time,
        },
      })
      .from(schoolDay)
      .leftJoin(effective, sql`true`)
      .leftJoinLateral(blocks, sql`true`)
      .orderBy(asc(effective.class_number), asc(blocks.position));

    // В неучебный день строк нет. В учебный день LEFT JOIN сохраняет строку даже без звонков.
    if (rows.length === 0) {
      return undefined;
    }
    return rows.flatMap(({ schedule, block }) =>
      schedule === null || block === null ? [] : [{ ...schedule, ...block }],
    );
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

  async saveSchedules(
    academicYearId: number,
    days: BellDayWrite[],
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

      const classIds = [...new Set(days.map((day) => day.class_id))];
      const existingClasses = await tx
        .select({ id: classes.id })
        .from(classes)
        .where(this.classScope(academicYearId, classIds))
        .for('share');
      if (existingClasses.length !== classIds.length) {
        return 'class-not-found' as const;
      }

      if (!(await this.hasActorWriteAccess(tx, actorId))) {
        return 'forbidden' as const;
      }

      const schedules = await tx
        .insert(bell_schedules)
        .values(days.map(toBellScheduleRow))
        .onConflictDoUpdate(bellScheduleUpdate)
        .returning(bellScheduleFields);
      const scheduleIds = schedules.map(({ id }) => id);
      const blocks = assignScheduleIds(days, schedules);

      await tx
        .delete(bell_blocks)
        .where(inArray(bell_blocks.schedule_id, scheduleIds));
      await tx.insert(bell_blocks).values(blocks);

      return this.findScheduleRows(inArray(bell_schedules.id, scheduleIds), tx);
    });
  }

  async deleteBellSchedule(id: number, actorId: string) {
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

      if (!(await this.hasActorWriteAccess(tx, actorId))) {
        return 'forbidden' as const;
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

  private async hasActorWriteAccess(tx: Transaction, actorId: string) {
    await tx.execute(userRowsForLock([actorId]));
    const roles = await tx.execute(
      schoolWriteRolesForShare(actorId, { deputyOnly: true }),
    );
    return roles.rows.length > 0;
  }

  private getBellBlockFields() {
    return {
      position: bell_blocks.position,
      type: bell_blocks.type,
      start_time: bell_blocks.start_time,
      end_time: bell_blocks.end_time,
    };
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
      .select({ ...bellScheduleFields, ...this.getBellBlockFields() })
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
}
