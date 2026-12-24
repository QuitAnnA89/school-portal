import { openAdminTransferCondition } from '@/features/administrators/utils/index.js';
import {
  lockUserSessions,
  revokeUserSessions,
} from '@/features/sessions/utils/index.js';
import {
  activeRoleCondition,
  activeUserCondition,
  noLoginBlockCondition,
  schoolToday,
  userNameFields,
  userRoleFields,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  admin_changes,
  class_subjects,
  classes,
  staff_dismissals,
  subjects,
  teacher_working_days,
  users,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  eq,
  exists,
  inArray,
  isNull,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { CreateStaffDismissalDto } from './dto/index.js';

type Assignments = Pick<CreateStaffDismissalDto, 'homerooms' | 'classSubjects'>;
type DismissalSnapshot = Awaited<
  ReturnType<StaffDismissalsRepository['findPreview']>
>;

@Injectable()
export class StaffDismissalsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findPreview(actorId: string, userId: string) {
    return this.db.transaction((tx) => this.findSnapshot(tx, actorId, userId), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  async create(
    actorId: string,
    userId: string,
    assignments: Assignments,
    confirm: (
      snapshot: DismissalSnapshot,
      activeTeachers: Set<string>,
    ) => {
      removedRoles: Role[];
      remainingRoles: Role[];
    },
  ) {
    return this.db.transaction(
      async (tx) => {
        await this.lockOpenYears(tx);
        const teacherIds = [
          ...new Set(
            [...assignments.homerooms, ...assignments.classSubjects].flatMap(
              ({ teacherId }) => (teacherId === null ? [] : [teacherId]),
            ),
          ),
        ];
        await this.lockAccounts(tx, [
          ...new Set([actorId, userId, ...teacherIds]),
        ]);

        const snapshot = await this.findSnapshot(tx, actorId, userId);
        const teacherRows =
          teacherIds.length === 0
            ? []
            : await tx
                .select({ id: users.id })
                .from(users)
                .innerJoin(users_roles, eq(users_roles.user_id, users.id))
                .where(
                  and(
                    inArray(users.id, teacherIds),
                    eq(users_roles.role, 'teacher'),
                    activeUserCondition(),
                    activeRoleCondition(),
                  ),
                );
        const roles = confirm(
          snapshot,
          new Set(teacherRows.map(({ id }) => id)),
        );

        await this.updateAssignments(tx, assignments);
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, userId),
              inArray(users_roles.role, roles.removedRoles),
            ),
          );
        await tx
          .delete(teacher_working_days)
          .where(eq(teacher_working_days.teacher_id, userId));
        await tx.execute(lockUserSessions(userId));
        await tx.execute(revokeUserSessions(userId));

        const [dismissal] = await tx
          .insert(staff_dismissals)
          .values({
            user_id: userId,
            dismissed_by: actorId,
            dismissed_at: sql`statement_timestamp()`,
            removed_teacher: roles.removedRoles.includes('teacher'),
            removed_deputy: roles.removedRoles.includes('deputy'),
          })
          .returning({
            id: staff_dismissals.id,
            userId: staff_dismissals.user_id,
            dismissedBy: staff_dismissals.dismissed_by,
            dismissedAt: staff_dismissals.dismissed_at,
          });
        return { ...dismissal, ...roles };
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async lockOpenYears(tx: Transaction) {
    const lockedIds: number[] = [];
    for (;;) {
      const openYears = tx
        .select({ id: academic_years.id })
        .from(academic_years)
        .where(this.openYearCondition());
      const years = await tx
        .select({ id: academic_years.id })
        .from(academic_years)
        .where(
          and(
            inArray(academic_years.id, openYears),
            lockedIds.length === 0
              ? undefined
              : notInArray(academic_years.id, lockedIds),
          ),
        )
        .orderBy(academic_years.id)
        .for('update');
      if (years.length === 0) {
        return;
      }
      // Блокируем выбранные ID даже после закрытия года и перечитываем новый черновик.
      lockedIds.push(...years.map(({ id }) => id));
    }
  }

  private async lockAccounts(tx: Transaction, userIds: string[]) {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, userIds))
      .orderBy(users.id)
      .for('update');
    await tx
      .select(userRoleFields)
      .from(users_roles)
      .where(inArray(users_roles.user_id, userIds))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');
  }

  private async findSnapshot(tx: Transaction, actorId: string, userId: string) {
    const today = schoolToday();
    const accounts = await tx
      .select({
        profile: { ...userNameFields, email: users.email },
        actorLoginAllowed: sql<boolean>`CASE WHEN ${users.id} = ${actorId} THEN ${noLoginBlockCondition(users.id)} ELSE false END`,
        role: users_roles.role,
        active: sql<boolean>`${activeRoleCondition(today)}`,
        future: sql<boolean>`coalesce(${users_roles.start_date} > ${today}, false)`,
        startDate: users_roles.start_date,
        endDate: users_roles.end_date,
        roleCreatedAt: sql<string | null>`${users_roles.created_at}::text`,
      })
      .from(users)
      .leftJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(and(inArray(users.id, [actorId, userId]), activeUserCondition()))
      .orderBy(users.id, users_roles.role);

    const [history] = await tx
      .select({
        previousDismissals: count(staff_dismissals.id),
        incomingAdminTransfer: sql<boolean>`${exists(
          tx
            .select({ id: admin_changes.id })
            .from(admin_changes)
            .where(
              and(
                eq(admin_changes.recipient_id, userId),
                openAdminTransferCondition(),
              ),
            ),
        )}`,
      })
      .from(staff_dismissals)
      .where(eq(staff_dismissals.user_id, userId));

    const homerooms = await tx
      .select(this.getClassFields())
      .from(classes)
      .innerJoin(
        academic_years,
        eq(classes.academic_year_id, academic_years.id),
      )
      .where(
        and(eq(classes.homeroom_teacher_id, userId), this.openYearCondition()),
      )
      .orderBy(academic_years.start_year, classes.class_number, classes.id);
    const classSubjects = await tx
      .select({
        ...this.getClassFields(),
        id: class_subjects.id,
        subjectId: subjects.id,
        subjectName: subjects.name,
        lessonsPerWeek: class_subjects.lessons_per_week,
      })
      .from(class_subjects)
      .innerJoin(classes, eq(class_subjects.class_id, classes.id))
      .innerJoin(
        academic_years,
        eq(classes.academic_year_id, academic_years.id),
      )
      .innerJoin(subjects, eq(class_subjects.subject_id, subjects.id))
      .where(
        and(
          this.openYearCondition(),
          eq(class_subjects.teacher_id, userId),
          isNull(class_subjects.deleted_at),
        ),
      )
      .orderBy(
        academic_years.start_year,
        classes.class_number,
        class_subjects.id,
      );

    return {
      actor: accounts.filter(({ profile }) => profile.id === actorId),
      employee: accounts.filter(({ profile }) => profile.id === userId),
      history,
      homerooms,
      classSubjects,
    };
  }

  private getClassFields() {
    return {
      classId: classes.id,
      academicYearId: academic_years.id,
      startYear: academic_years.start_year,
      classNumber: classes.class_number,
    };
  }

  private openYearCondition() {
    return inArray(academic_years.status, ['current', 'draft']);
  }

  private async updateAssignments(
    tx: Transaction,
    { homerooms, classSubjects }: Assignments,
  ) {
    if (homerooms.length > 0) {
      const replacements = homerooms.map(
        ({ classId, teacherId }) =>
          sql`WHEN ${classId}::uuid THEN ${teacherId}::uuid`,
      );
      await tx
        .update(classes)
        .set({
          homeroom_teacher_id: sql`CASE ${classes.id} ${sql.join(replacements, sql` `)} END`,
        })
        .where(
          inArray(
            classes.id,
            homerooms.map(({ classId }) => classId),
          ),
        );
    }
    if (classSubjects.length > 0) {
      const replacements = classSubjects.map(
        ({ id, teacherId }) => sql`WHEN ${id}::integer THEN ${teacherId}::uuid`,
      );
      await tx
        .update(class_subjects)
        .set({
          teacher_id: sql`CASE ${class_subjects.id} ${sql.join(replacements, sql` `)} END`,
        })
        .where(
          inArray(
            class_subjects.id,
            classSubjects.map(({ id }) => id),
          ),
        );
    }
  }
}
