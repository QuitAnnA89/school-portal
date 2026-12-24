import {
  hasSchoolWriteRole,
  schoolWriteRolesForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  bellScheduleFields,
  bellScheduleUpdate,
} from '@/features/bell-times/index.js';
import type { BellDayWrite } from '@/features/bell-times/interfaces/index.js';
import {
  assignScheduleIds,
  toBellScheduleRow,
} from '@/features/bell-times/utils/index.js';
import { termDateUpdate } from '@/features/terms/index.js';
import { toTermRow } from '@/features/terms/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  bell_blocks,
  bell_schedules,
  class_subjects,
  classes,
  school_breaks,
  subjects,
  terms,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { PreviewAcademicYearCopyDto } from './dto/index.js';
import type { CopyPlan, CopySnapshot } from './interfaces/index.js';

type SelectedRows = Omit<CopySnapshot, 'subjects'> & {
  subjects: Omit<CopySnapshot['subjects'][number], 'teacherActive'>[];
};

@Injectable()
export class AcademicYearCopyRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findSnapshot(
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
  ): Promise<CopySnapshot> {
    return this.db.transaction(
      async (tx) => {
        const rows = await this.findSelectedRows(tx, targetId, dto, false);
        const teacherIds = this.getSourceTeacherIds(rows, dto);
        const activeTeacherIds = await this.findActiveTeacherIds(
          tx,
          teacherIds,
        );
        return this.toSnapshot(rows, dto.sourceYearId, activeTeacherIds);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async apply(
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
    actorId: string,
    buildPlan: (snapshot: CopySnapshot) => CopyPlan,
  ): Promise<CopyPlan | 'forbidden'> {
    return this.db.transaction(
      async (tx) => {
        const rows = await this.findSelectedRows(tx, targetId, dto, true);
        const teacherIds = this.getSourceTeacherIds(rows, dto);
        // При переносе нагрузки сохраняются действующие назначения в черновике.
        const targetTeacherIds = rows.subjects.flatMap(
          ({ yearId, deleted, teacherId }) =>
            yearId === targetId && !deleted && teacherId !== null
              ? [teacherId]
              : [],
        );
        await tx.execute(
          userRowsForLock([
            ...new Set([actorId, ...teacherIds, ...targetTeacherIds]),
          ]),
        );
        const roles = await tx.select().from(
          schoolWriteRolesForShare(actorId, {
            deputyOnly: dto.bellTimes,
            teacherIds,
            teacherCondition: isNull(users.deleted_at),
          }).as('copy_roles'),
        );
        if (!hasSchoolWriteRole(roles)) {
          return 'forbidden' as const;
        }

        const activeTeacherIds = new Set(
          roles.flatMap(({ userId, role }) =>
            role === 'teacher' ? [userId] : [],
          ),
        );
        const snapshot = this.toSnapshot(
          rows,
          dto.sourceYearId,
          activeTeacherIds,
        );
        const plan = buildPlan(snapshot);
        const targetClasses = snapshot.classes.filter(
          ({ yearId }) => yearId === targetId,
        );
        const classIds = new Map(
          targetClasses.map(({ classNumber, id }) => [classNumber, id]),
        );

        if (plan.classes.length > 0) {
          const created = await tx
            .insert(classes)
            .values(
              plan.classes.map((classNumber) => ({
                academic_year_id: targetId,
                class_number: classNumber,
              })),
            )
            .returning({ id: classes.id, classNumber: classes.class_number });
          for (const { id, classNumber } of created) {
            classIds.set(classNumber, id);
          }
        }

        await this.applySubjects(tx, plan.subjects, classIds);
        await this.applyTerms(tx, targetId, plan.terms);
        await this.applySchoolBreaks(tx, targetId, plan.schoolBreaks);
        await this.applyBellTimes(tx, plan.bellTimes, classIds);
        return plan;
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async findSelectedRows(
    tx: Transaction,
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
    lockRows: boolean,
  ): Promise<SelectedRows> {
    const yearIds = [dto.sourceYearId, targetId];
    const yearQuery = tx
      .select({
        id: academic_years.id,
        startYear: academic_years.start_year,
        status: academic_years.status,
        maxClassNumber: academic_years.max_class_number,
      })
      .from(academic_years)
      .where(inArray(academic_years.id, yearIds))
      .orderBy(academic_years.id);
    const years = await (lockRows ? yearQuery.for('update') : yearQuery);
    const source = years.find(({ id }) => id === dto.sourceYearId);
    const target = years.find(({ id }) => id === targetId);
    if (
      source === undefined ||
      source.status === 'draft' ||
      target?.status !== 'draft'
    ) {
      return {
        years,
        classes: [],
        subjects: [],
        terms: [],
        schoolBreaks: [],
        bellTimes: [],
      };
    }

    const classRows =
      dto.classes || dto.subjects || dto.teachers || dto.bellTimes
        ? await this.findClasses(tx, yearIds, dto.classNumbers ?? [])
        : [];
    const sourceClassIds = classRows
      .filter(({ yearId }) => yearId === dto.sourceYearId)
      .map(({ id }) => id);
    const targetClassIds = classRows
      .filter(({ yearId }) => yearId === targetId)
      .map(({ id }) => id);

    return {
      years,
      classes: classRows,
      subjects:
        dto.subjects || dto.teachers
          ? await this.findSubjects(
              tx,
              lockRows,
              sourceClassIds,
              targetClassIds,
            )
          : [],
      terms: dto.terms ? await this.findTerms(tx, yearIds) : [],
      schoolBreaks: dto.schoolBreaks
        ? await this.findSchoolBreaks(tx, yearIds)
        : [],
      bellTimes: dto.bellTimes
        ? await this.findBellTimes(
            tx,
            sourceClassIds,
            targetClassIds,
            dto.bellTimesDate,
          )
        : [],
    };
  }

  private findClasses(
    tx: Transaction,
    yearIds: number[],
    classNumbers: number[],
  ) {
    return tx
      .select({
        id: classes.id,
        yearId: classes.academic_year_id,
        classNumber: classes.class_number,
      })
      .from(classes)
      .where(
        and(
          inArray(classes.academic_year_id, yearIds),
          inArray(classes.class_number, classNumbers),
        ),
      )
      .orderBy(classes.academic_year_id, classes.class_number);
  }

  private async findSubjects(
    tx: Transaction,
    lockRows: boolean,
    sourceClassIds: string[],
    targetClassIds: string[],
  ): Promise<SelectedRows['subjects']> {
    if (sourceClassIds.length === 0 && targetClassIds.length === 0) {
      return [];
    }

    const query = tx
      .select({
        yearId: classes.academic_year_id,
        classNumber: classes.class_number,
        subjectId: subjects.id,
        name: subjects.name,
        lessonsPerWeek: class_subjects.lessons_per_week,
        teacherId: class_subjects.teacher_id,
        deleted: sql<boolean>`${class_subjects.deleted_at} IS NOT NULL`,
      })
      .from(class_subjects)
      .innerJoin(classes, eq(classes.id, class_subjects.class_id))
      .innerJoin(subjects, eq(subjects.id, class_subjects.subject_id))
      .where(
        or(
          and(
            inArray(class_subjects.class_id, sourceClassIds),
            isNull(class_subjects.deleted_at),
          ),
          inArray(class_subjects.class_id, targetClassIds),
        ),
      )
      .orderBy(subjects.id, classes.academic_year_id, classes.class_number);
    return lockRows ? query.for('share', { of: subjects }) : query;
  }

  private getSourceTeacherIds(
    rows: SelectedRows,
    dto: PreviewAcademicYearCopyDto,
  ) {
    return dto.teachers
      ? [
          ...new Set(
            rows.subjects.flatMap(({ yearId, teacherId }) =>
              yearId === dto.sourceYearId && teacherId !== null
                ? [teacherId]
                : [],
            ),
          ),
        ]
      : [];
  }

  private toSnapshot(
    rows: SelectedRows,
    sourceYearId: number,
    activeTeacherIds: Set<string>,
  ): CopySnapshot {
    return {
      ...rows,
      subjects: rows.subjects.map((row) => ({
        ...row,
        teacherActive:
          row.yearId === sourceYearId &&
          row.teacherId !== null &&
          activeTeacherIds.has(row.teacherId),
      })),
    };
  }

  private async findActiveTeacherIds(tx: Transaction, teacherIds: string[]) {
    if (teacherIds.length === 0) {
      return new Set<string>();
    }

    const active = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(
        users_roles,
        and(eq(users_roles.user_id, users.id), eq(users_roles.role, 'teacher')),
      )
      .where(and(inArray(users.id, teacherIds), isNull(users.deleted_at)))
      .orderBy(users.id);
    return new Set(active.map(({ id }) => id));
  }

  private findTerms(tx: Transaction, yearIds: number[]) {
    return tx
      .select({
        yearId: terms.academic_year_id,
        number: terms.number,
        startDate: terms.start_date,
        endDate: terms.end_date,
      })
      .from(terms)
      .where(inArray(terms.academic_year_id, yearIds))
      .orderBy(terms.academic_year_id, terms.number);
  }

  private findSchoolBreaks(tx: Transaction, yearIds: number[]) {
    return tx
      .select({
        yearId: school_breaks.academic_year_id,
        id: school_breaks.id,
        name: school_breaks.name,
        type: school_breaks.type,
        startDate: school_breaks.start_date,
        endDate: school_breaks.end_date,
      })
      .from(school_breaks)
      .where(inArray(school_breaks.academic_year_id, yearIds))
      .orderBy(
        school_breaks.academic_year_id,
        school_breaks.start_date,
        school_breaks.id,
      );
  }

  private async findBellTimes(
    tx: Transaction,
    sourceClassIds: string[],
    targetClassIds: string[],
    date?: string,
  ): Promise<CopySnapshot['bellTimes']> {
    if (sourceClassIds.length === 0 && targetClassIds.length === 0) {
      return [];
    }

    const sourceScheduleIds = tx
      .selectDistinctOn([bell_schedules.class_id, bell_schedules.weekday], {
        id: bell_schedules.id,
      })
      .from(bell_schedules)
      .where(
        and(
          inArray(bell_schedules.class_id, sourceClassIds),
          eq(bell_schedules.one_off, false),
          date === undefined
            ? undefined
            : lte(bell_schedules.effective_from, date),
        ),
      )
      .orderBy(
        bell_schedules.class_id,
        bell_schedules.weekday,
        desc(bell_schedules.effective_from),
      );

    const rows = await tx
      .select({
        yearId: classes.academic_year_id,
        id: bell_schedules.id,
        classNumber: classes.class_number,
        weekday: bell_schedules.weekday,
        effectiveFrom: bell_schedules.effective_from,
        block: {
          type: bell_blocks.type,
          startTime: bell_blocks.start_time,
          endTime: bell_blocks.end_time,
        },
      })
      .from(bell_schedules)
      .innerJoin(classes, eq(classes.id, bell_schedules.class_id))
      .leftJoin(bell_blocks, eq(bell_blocks.schedule_id, bell_schedules.id))
      .where(
        and(
          eq(bell_schedules.one_off, false),
          inArray(bell_schedules.class_id, [
            ...sourceClassIds,
            ...targetClassIds,
          ]),
          or(
            inArray(bell_schedules.class_id, targetClassIds),
            inArray(bell_schedules.id, sourceScheduleIds),
          ),
        ),
      )
      .orderBy(
        classes.academic_year_id,
        classes.class_number,
        bell_schedules.weekday,
        bell_schedules.effective_from,
        bell_blocks.position,
      );

    const schedules: CopySnapshot['bellTimes'] = [];
    for (const { block, ...row } of rows) {
      let schedule = schedules.at(-1);
      if (schedule?.id !== row.id) {
        schedule = { ...row, blocks: [] };
        schedules.push(schedule);
      }
      if (block !== null) {
        schedule.blocks.push({
          type: block.type,
          startTime: block.startTime.slice(0, 5),
          endTime: block.endTime.slice(0, 5),
        });
      }
    }
    return schedules;
  }

  private async applySubjects(
    tx: Transaction,
    changes: CopyPlan['subjects'],
    classIds: Map<number, string>,
  ) {
    const removed = changes.filter(({ after }) => after === null);
    if (removed.length > 0) {
      await tx
        .update(class_subjects)
        .set({ deleted_at: sql`now()` })
        .where(
          and(
            isNull(class_subjects.deleted_at),
            or(
              ...removed.map(({ classNumber, subjectId }) =>
                and(
                  eq(
                    class_subjects.class_id,
                    this.getClassId(classIds, classNumber),
                  ),
                  eq(class_subjects.subject_id, subjectId),
                ),
              ),
            ),
          ),
        );
    }

    const upsert = changes.flatMap(({ classNumber, subjectId, after }) =>
      after === null
        ? []
        : [
            {
              class_id: this.getClassId(classIds, classNumber),
              subject_id: subjectId,
              lessons_per_week: after.lessonsPerWeek,
              teacher_id: after.teacherId,
            },
          ],
    );
    if (upsert.length > 0) {
      await tx
        .insert(class_subjects)
        .values(upsert)
        .onConflictDoUpdate({
          target: [class_subjects.class_id, class_subjects.subject_id],
          set: {
            lessons_per_week: sql`excluded.lessons_per_week`,
            teacher_id: sql`excluded.teacher_id`,
            deleted_at: null,
          },
        });
    }
  }

  private async applyTerms(
    tx: Transaction,
    targetId: number,
    changes: CopyPlan['terms'],
  ) {
    if (changes.length > 0) {
      await tx
        .insert(terms)
        .values(
          changes.map(({ number, after }) => ({
            academic_year_id: targetId,
            ...toTermRow({ number, ...after }),
          })),
        )
        .onConflictDoUpdate(termDateUpdate);
    }
  }

  private async applySchoolBreaks(
    tx: Transaction,
    targetId: number,
    changes: CopyPlan['schoolBreaks'],
  ) {
    if (changes.remove.length > 0) {
      await tx.delete(school_breaks).where(
        and(
          eq(school_breaks.academic_year_id, targetId),
          inArray(
            school_breaks.id,
            changes.remove.map(({ id }) => id),
          ),
        ),
      );
    }
    if (changes.add.length > 0) {
      await tx.insert(school_breaks).values(
        changes.add.map((row) => ({
          academic_year_id: targetId,
          name: row.name,
          type: row.type,
          start_date: row.startDate,
          end_date: row.endDate,
        })),
      );
    }
  }

  private async applyBellTimes(
    tx: Transaction,
    changes: CopyPlan['bellTimes'],
    classIds: Map<number, string>,
  ) {
    const removedIds = changes.flatMap(({ before, after }) =>
      before
        .filter(({ effectiveFrom }) => effectiveFrom !== after?.effectiveFrom)
        .map(({ id }) => id),
    );
    if (removedIds.length > 0) {
      await tx
        .delete(bell_schedules)
        .where(
          and(
            inArray(bell_schedules.id, removedIds),
            eq(bell_schedules.one_off, false),
          ),
        );
    }

    const days: BellDayWrite[] = changes.flatMap(
      ({ classNumber, weekday, after }) =>
        after === null
          ? []
          : [
              {
                class_id: this.getClassId(classIds, classNumber),
                weekday,
                effective_from: after.effectiveFrom,
                one_off: false,
                blocks: after.blocks,
              },
            ],
    );
    if (days.length === 0) {
      return;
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
    if (blocks.length > 0) {
      await tx.insert(bell_blocks).values(blocks);
    }
  }

  private getClassId(classIds: Map<number, string>, classNumber: number) {
    const classId = classIds.get(classNumber);
    if (classId === undefined) {
      throw new Error('Не удалось найти класс черновика для копирования');
    }
    return classId;
  }
}
