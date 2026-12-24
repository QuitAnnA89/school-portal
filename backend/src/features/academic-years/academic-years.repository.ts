import {
  activeRoleCondition,
  activeStudentCondition,
  noLoginBlockCondition,
  schoolWriteRolesForShare,
  userNameFields,
  userNameOrder,
  userRoleFields,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  MAX_ACADEMIC_START_YEAR,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type {
  TransitionPlan,
  TransitionSnapshot,
  TransitionYearError,
} from './interfaces/index.js';
import { academicYearStateFields } from './utils/index.js';

@Injectable()
export class AcademicYearsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findById(id: number) {
    const rows = await this.db
      .select({ id: academic_years.id, ...academicYearStateFields })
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

  async findTransitionSnapshot(
    currentYearId: number,
  ): Promise<TransitionSnapshot | TransitionYearError> {
    return this.db.transaction(
      async (tx) => {
        const years = await this.findTransitionYears(tx, currentYearId, false);
        if (typeof years === 'string') {
          return years;
        }
        return this.findTransitionRows(tx, years);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async startNextYear(
    currentYearId: number,
    actorId: string,
    buildPlan: (
      snapshot: TransitionSnapshot,
    ) => Omit<TransitionPlan, 'preview'>,
  ) {
    return this.db.transaction(
      async (tx) => {
        const years = await this.findTransitionYears(tx, currentYearId, true);
        if (typeof years === 'string') {
          return years;
        }
        const { current, draft: next } = years;
        const canStart = await this.lockTransitionAccounts(tx, actorId, [
          current.id,
          next.id,
        ]);
        if (!canStart) {
          return 'forbidden' as const;
        }

        const snapshot = await this.findTransitionRows(tx, years);
        const plan = buildPlan(snapshot);
        if (plan.closePeriodIds.length > 0) {
          await tx
            .update(class_students)
            .set({ end_date: plan.currentEndDate })
            .where(inArray(class_students.id, plan.closePeriodIds));
        }
        if (plan.enrollments.length > 0) {
          await tx.insert(class_students).values(plan.enrollments);
        }

        await this.updateYearStatus(tx, current.id, 'closed');
        await this.updateYearStatus(tx, next.id, 'current');
        const [draft] = await tx
          .insert(academic_years)
          .values({
            start_year: next.start_year + 1,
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
      },
      { isolationLevel: 'read committed' },
    );
  }

  async updateMaxClassNumber(
    id: number,
    maxClassNumber: number,
    actorId: string,
  ) {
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

      await tx.execute(userRowsForLock([actorId]));
      const roles = await tx.execute(schoolWriteRolesForShare(actorId));
      if (roles.rows.length === 0) {
        return 'forbidden' as const;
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

  private async findTransitionYears(
    tx: Transaction,
    currentYearId: number,
    lockRows: boolean,
  ): Promise<
    Pick<TransitionSnapshot, 'current' | 'draft'> | TransitionYearError
  > {
    const query = this.findCurrentAndDraftRows(tx).orderBy(academic_years.id);
    const years = await (lockRows ? query.for('update') : query);
    const current = years.find((year) => year.status === 'current');
    if (current?.id !== currentYearId) {
      return 'not-current';
    }
    const draft = years.find((year) => year.status === 'draft');
    if (draft === undefined || draft.start_year !== current.start_year + 1) {
      return 'invalid-draft';
    }
    if (draft.start_year + 1 > MAX_ACADEMIC_START_YEAR) {
      return 'year-limit-reached';
    }
    return { current, draft };
  }

  private async lockTransitionAccounts(
    tx: Transaction,
    actorId: string,
    yearIds: number[],
  ): Promise<boolean> {
    const participants = tx
      .select({ studentId: class_students.student_id })
      .from(class_students)
      .innerJoin(classes, eq(classes.id, class_students.class_id))
      .where(inArray(classes.academic_year_id, yearIds));
    const accounts = await tx
      .select({ id: users.id, deletedAt: users.deleted_at })
      .from(users)
      .where(or(eq(users.id, actorId), inArray(users.id, participants)))
      .orderBy(users.id)
      .for('update');
    if (
      !accounts.some(
        ({ id, deletedAt }) => id === actorId && deletedAt === null,
      )
    ) {
      return false;
    }

    // FOR UPDATE на аккаунтах блокирует добавление ролей по FK,
    // FOR SHARE защищает назначенные роли до окончания перехода.
    const roles = await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(
        and(
          inArray(
            users_roles.user_id,
            accounts.map(({ id }) => id),
          ),
          activeRoleCondition(),
          noLoginBlockCondition(actorId),
        ),
      )
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');
    return roles.some(
      ({ user_id, role }) =>
        user_id === actorId && (role === 'director' || role === 'deputy'),
    );
  }

  private async findTransitionRows(
    tx: Transaction,
    years: Pick<TransitionSnapshot, 'current' | 'draft'>,
  ): Promise<TransitionSnapshot> {
    const yearIds = [years.current.id, years.draft.id];
    const classRows = await tx
      .select({
        id: classes.id,
        yearId: classes.academic_year_id,
        classNumber: classes.class_number,
      })
      .from(classes)
      .where(inArray(classes.academic_year_id, yearIds))
      .orderBy(classes.academic_year_id, classes.class_number);
    const periods = await tx
      .select({
        id: class_students.id,
        yearId: classes.academic_year_id,
        classId: classes.id,
        classNumber: classes.class_number,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
        student: userNameFields,
        activeStudent: sql<boolean>`(${activeStudentCondition()})`,
      })
      .from(class_students)
      .innerJoin(classes, eq(classes.id, class_students.class_id))
      .innerJoin(users, eq(users.id, class_students.student_id))
      .where(inArray(classes.academic_year_id, yearIds))
      .orderBy(classes.class_number, ...userNameOrder, class_students.id);
    return { ...years, classes: classRows, periods };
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
