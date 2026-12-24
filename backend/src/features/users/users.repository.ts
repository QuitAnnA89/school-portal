import { classesInYearForKeyShare } from '@/features/classes/utils/index.js';
import { academicYearStateFields } from '@/features/academic-years/utils/index.js';
import type { validateEnrollment } from '@/features/class-students/utils/index.js';
import {
  lockUserSessions,
  revokeUserSessions,
} from '@/features/sessions/utils/index.js';
import {
  hasOpenStaffDismissal,
  staffAdultCondition,
} from '@/features/staff-dismissals/utils/index.js';
import { defaultTeacherWorkingDayRows } from '@/features/teacher-working-days/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  deputy_appointments,
  rolesEnum,
  staff_dismissals,
  teacher_working_days,
  users,
  users_roles,
  type NewClassStudent,
  type NewUser,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  activeRoleCondition,
  activeUserCondition,
  deputyAppointmentRows,
  getUserSearchExpressions,
  loginAllowedCondition,
  noLoginBlockCondition,
  orderedUserRoles,
  ROLE_GRANTORS,
  schoolToday,
  userNameFields,
  userNameOrder,
  userProfileFields,
  userRoleFields,
  type AdultRole,
} from './utils/index.js';

type DeputySelection = {
  actorId: string;
  userId: string | undefined;
  previousUserId: string | undefined;
};

type DeputyTerm = { startDate: string | null; endDate: string | null };

type DeputySnapshot = Awaited<
  ReturnType<UsersRepository['findDeputyAppointmentPreview']>
>;

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findUsers(
    search: string | undefined,
    role: Role | undefined,
    page: number,
    limit: number,
  ) {
    // У подсчёта и страницы одна дата, даже если между ними наступила полночь.
    const activeRole = activeRoleCondition(
      schoolToday(sql`transaction_timestamp()`),
    );
    const hasRole = exists(
      this.db
        .select({ userId: users_roles.user_id })
        .from(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.id),
            activeRole,
            role === undefined ? undefined : eq(users_roles.role, role),
          ),
        ),
    );
    const { matches, rank } = getUserSearchExpressions(search);
    const filters = and(activeUserCondition(), hasRole, matches);
    const offset = (page - 1) * limit;

    return this.db.transaction(
      async (tx) => {
        const total = await tx.$count(users, filters);
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            ...userProfileFields,
            roles: orderedUserRoles,
          })
          .from(users)
          .innerJoin(
            users_roles,
            and(eq(users_roles.user_id, users.id), activeRole),
          )
          .where(filters)
          .groupBy(users.id)
          .orderBy(...(rank ? [rank] : []), ...userNameOrder)
          .limit(limit)
          .offset(offset);

        return { rows, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async findDeputies(search: string | undefined, page: number, limit: number) {
    const { matches, rank } = getUserSearchExpressions(search);
    const deputyRole = alias(users_roles, 'deputy_role');
    const filters = and(
      activeUserCondition(),
      isNotNull(users.email),
      notExists(this.findRoleForProfile('student')),
      or(
        exists(this.findRoleForProfile('deputy')),
        exists(this.findDeputyHistory()),
      ),
      matches,
    );
    const offset = (page - 1) * limit;

    return this.db.transaction(
      async (tx) => {
        const total = await tx.$count(users, filters);
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            ...userNameFields,
            email: sql<string>`${users.email}`,
            roles: orderedUserRoles,
            startDate: deputyRole.start_date,
            endDate: deputyRole.end_date,
            today: sql<string>`${schoolToday()}::text`,
          })
          .from(users)
          .leftJoin(
            deputyRole,
            and(
              eq(deputyRole.user_id, users.id),
              eq(deputyRole.role, 'deputy'),
            ),
          )
          .leftJoin(
            users_roles,
            and(eq(users_roles.user_id, users.id), activeRoleCondition()),
          )
          .where(filters)
          .groupBy(users.id, deputyRole.start_date, deputyRole.end_date)
          .orderBy(...(rank ? [rank] : []), ...userNameOrder)
          .limit(limit)
          .offset(offset);

        return { rows, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async findDeputyAppointmentPreview(selection: DeputySelection) {
    return this.db.transaction(
      (tx) => this.findDeputySnapshot(tx, selection, false),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async createDeputyAppointment<Confirmation>(
    appointment: DeputySelection & DeputyTerm,
    newUser: NewUser | undefined,
    confirm: (snapshot: DeputySnapshot) => Confirmation,
  ) {
    return this.db.transaction(
      async (tx) => {
        const { actorId, previousUserId, startDate, endDate } = appointment;
        const snapshot = await this.findDeputySnapshot(tx, appointment, true);
        const confirmation = confirm(snapshot);

        let { userId } = appointment;
        if (newUser !== undefined) {
          userId = (await this.insertUser(tx, newUser)).id;
        }
        if (userId === undefined) {
          throw new Error('В назначении завуча отсутствует получатель');
        }

        if (
          snapshot.successor &&
          !snapshot.successor.roles.some(({ active }) => active)
        ) {
          // Повторное назначение не должно восстановить старые сеансы.
          await this.revokeDeputySessions(tx, userId);
        }

        const rows = deputyAppointmentRows(
          userId,
          actorId,
          startDate,
          endDate,
          previousUserId,
        );
        if (snapshot.successor?.roles.some(({ role }) => role === 'deputy')) {
          await tx
            .update(users_roles)
            .set(rows.renewedTerm)
            .where(
              and(
                eq(users_roles.user_id, userId),
                eq(users_roles.role, 'deputy'),
              ),
            );
        } else {
          await tx.insert(users_roles).values(rows.role);
        }

        if (previousUserId !== undefined) {
          await tx
            .delete(users_roles)
            .where(
              and(
                eq(users_roles.user_id, previousUserId),
                eq(users_roles.role, 'deputy'),
              ),
            );
          await this.revokeDeputySessions(tx, previousUserId);
        }

        await tx.insert(deputy_appointments).values(rows.history);

        return { userId, confirmation };
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findUserByEmail(email: string) {
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    return rows.at(0);
  }

  async findStudentLoginCandidates(base: string) {
    const pattern = `^${base.replace('.', '\\.')}[0-9]*$`;
    const rows = await this.db
      .select({ login: users.login })
      .from(users)
      .where(sql`${users.login} ~ ${pattern}`);

    return rows.map(({ login }) => login);
  }

  async createWithRoles(data: NewUser, roles: Role[]) {
    return this.db.transaction(async (tx) => {
      return this.insertUserWithRoles(tx, data, roles);
    });
  }

  async createAdult(data: NewUser, role: AdultRole, actorId: string) {
    return this.db.transaction(async (tx) => {
      const roles = await this.lockActorRoles(tx, actorId);
      if (!ROLE_GRANTORS.some((allowed) => roles.includes(allowed))) {
        return undefined;
      }
      return this.insertUserWithRoles(tx, data, [role]);
    });
  }

  async createStudentWithEnrollment(
    data: NewUser,
    enrollment: Pick<NewClassStudent, 'class_id' | 'start_date'>,
    actorId: string,
    validate: typeof validateEnrollment,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select({ id: academic_years.id, ...academicYearStateFields })
        .from(academic_years)
        .innerJoin(classes, eq(classes.academic_year_id, academic_years.id))
        .where(eq(classes.id, enrollment.class_id))
        .for('share', { of: academic_years });
      if (year === undefined) {
        return undefined;
      }

      const actorRoles = await this.lockActorRoles(tx, actorId);
      const lockedClasses = await tx.execute(
        classesInYearForKeyShare(year.id, [enrollment.class_id]),
      );
      if (lockedClasses.rows.length === 0) {
        return undefined;
      }
      validate(year, actorRoles, enrollment.start_date);

      const user = await this.insertUserWithRoles(tx, data, ['student']);
      await tx.insert(class_students).values({
        ...enrollment,
        student_id: user.id,
        end_date: null,
      });

      return user;
    });
  }

  async grantRole(userId: string, actorId: string, role: AdultRole) {
    return this.db.transaction(async (tx) => {
      const profiles = await this.lockActiveProfiles(tx, [userId, actorId]);
      if (!profiles.some((profile) => profile.id === actorId)) {
        return 'forbidden' as const;
      }

      const roles = await this.lockRolesByUserIds(
        tx,
        actorId,
        profiles.map((profile) => profile.id),
        role === 'teacher' ? userId : undefined,
      );
      const actorRoles = roles
        .filter((entry) => entry.user_id === actorId)
        .map((entry) => entry.role);
      if (!ROLE_GRANTORS.some((allowed) => actorRoles.includes(allowed))) {
        return 'forbidden' as const;
      }

      const user = profiles.find((profile) => profile.id === userId);
      const userRoles = roles
        .filter((entry) => entry.user_id === userId)
        .map((entry) => entry.role);
      if (user === undefined) {
        return undefined;
      }
      if (roles.at(0)?.rehireRequired) {
        return 'rehire-required' as const;
      }
      if (userRoles.length === 0) {
        return undefined;
      }
      if (
        user.email === null ||
        user.login !== null ||
        userRoles.includes('student')
      ) {
        return 'not-adult' as const;
      }
      if (userRoles.includes(role)) {
        return 'role-exists' as const;
      }

      await this.insertRolesWithWorkingDays(tx, user.id, [role]);
      return {
        user,
        roles: rolesEnum.enumValues.filter(
          (value) => value === role || userRoles.includes(value),
        ),
      };
    });
  }

  async findActiveUserRoles(userId: string): Promise<Role[]> {
    const rows = await this.db
      .select({ role: users_roles.role })
      .from(users_roles)
      .innerJoin(users, eq(users_roles.user_id, users.id))
      .where(
        and(eq(users.id, userId), activeUserCondition(), activeRoleCondition()),
      )
      .orderBy(users_roles.role);

    return rows.map((row) => row.role);
  }

  async findActiveUserNameAndRoles(userId: string) {
    return this.db
      .select({
        ...userNameFields,
        role: users_roles.role,
      })
      .from(users)
      .innerJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(
        and(eq(users.id, userId), activeUserCondition(), activeRoleCondition()),
      )
      .orderBy(users_roles.role);
  }

  async findCredentialsByIdentifier(
    field: 'email' | 'login',
    identifier: string,
  ) {
    const rows = await this.db
      .select({
        id: users.id,
        password_hash: users.password_hash,
      })
      .from(users)
      .where(and(eq(users[field], identifier), loginAllowedCondition()));

    return rows.at(0);
  }

  async findActiveProfileById(id: string) {
    const rows = await this.db
      .select(userProfileFields)
      .from(users)
      .where(and(eq(users.id, id), activeUserCondition()));

    return rows.at(0);
  }

  private async lockActiveProfiles(tx: Transaction, userIds: string[]) {
    return this.findProfilesByIds(tx, userIds, activeUserCondition()).for(
      'update',
    );
  }

  private findProfilesByIds(
    tx: Transaction,
    userIds: string[],
    condition: SQL | undefined,
  ) {
    return tx
      .select(userProfileFields)
      .from(users)
      .where(and(inArray(users.id, userIds), condition))
      .orderBy(users.id);
  }

  private async findDeputySnapshot(
    tx: Transaction,
    { actorId, userId, previousUserId }: DeputySelection,
    lock: boolean,
  ) {
    const ids = [...new Set([actorId, userId, previousUserId])].filter(
      (id) => id !== undefined,
    );
    const profileQuery = this.findProfilesByIds(
      tx,
      ids,
      isNull(users.deleted_at),
    );
    const profiles = await (lock ? profileQuery.for('update') : profileQuery);

    const rolesQuery = tx
      .select({
        ...userRoleFields,
        active: sql<boolean>`${activeRoleCondition()}`,
        startDate: users_roles.start_date,
        endDate: users_roles.end_date,
        createdAt: users_roles.created_at,
        today: sql<string>`${schoolToday()}::text`,
      })
      .from(users_roles)
      .where(
        and(
          inArray(
            users_roles.user_id,
            profiles.map(({ id }) => id),
          ),
          noLoginBlockCondition(actorId),
        ),
      )
      .orderBy(users_roles.user_id, users_roles.role);
    const roles = await (lock ? rolesQuery.for('share') : rolesQuery);

    // История меняет снимок даже после передачи должности туда и обратно.
    const participants = ids.filter(
      (id) => id === previousUserId || id === userId,
    );
    const history =
      participants.length > 0
        ? await tx
            .select({
              userId: users.id,
              total: tx.$count(this.findDeputyHistory().as('deputy_history')),
              loginAllowed: sql<boolean>`${noLoginBlockCondition(users.id)}`,
              rehireRequired:
                userId === undefined
                  ? sql<boolean>`false`
                  : sql<boolean>`CASE WHEN ${eq(users.id, userId)} THEN ${and(
                      staffAdultCondition(),
                      hasOpenStaffDismissal(),
                    )} ELSE false END`,
            })
            .from(users)
            .where(inArray(users.id, participants))
        : [];
    const account = (id: string | undefined, participant: boolean) => {
      const profile = profiles.find((row) => row.id === id);
      const entry = history.find((row) => row.userId === id);
      if (profile === undefined || (participant && !entry?.loginAllowed)) {
        return undefined;
      }
      return {
        profile,
        roles: roles
          .filter(({ user_id }) => user_id === id)
          .map(({ role, active, startDate, endDate, createdAt }) => ({
            role,
            active,
            startDate,
            endDate,
            createdAt,
          })),
        historyCount: entry?.total ?? 0,
      };
    };

    return {
      actor: account(actorId, false),
      previous: account(previousUserId, true),
      successor: account(userId, true),
      rehireRequired: history.some(({ rehireRequired }) => rehireRequired),
      today: roles.at(0)?.today,
    };
  }

  private findRoleForProfile(role: 'deputy' | 'student') {
    return this.db
      .select({ userId: users_roles.user_id })
      .from(users_roles)
      .where(
        and(eq(users_roles.user_id, users.id), eq(users_roles.role, role)),
      );
  }

  private findDeputyHistory() {
    // У завуча, назначенного до появления истории, первой записью может стать увольнение.
    return this.db
      .select({ id: deputy_appointments.id })
      .from(deputy_appointments)
      .where(
        or(
          eq(deputy_appointments.user_id, users.id),
          eq(deputy_appointments.previous_user_id, users.id),
        ),
      )
      .unionAll(
        this.db
          .select({ id: staff_dismissals.id })
          .from(staff_dismissals)
          .where(
            and(
              eq(staff_dismissals.user_id, users.id),
              eq(staff_dismissals.removed_deputy, true),
            ),
          ),
      );
  }

  private async revokeDeputySessions(tx: Transaction, userId: string) {
    await tx.execute(lockUserSessions(userId));
    await tx.execute(revokeUserSessions(userId));
  }

  private async lockActorRoles(tx: Transaction, actorId: string) {
    const [actor] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, actorId), activeUserCondition()))
      .for('update');
    if (actor === undefined) {
      return [];
    }

    const roles = await this.lockRolesByUserIds(tx, actor.id, [actor.id]);
    return roles.map(({ role }) => role);
  }

  private async lockRolesByUserIds(
    tx: Transaction,
    actorId: string,
    userIds: string[],
    rehireCheckUserId?: string,
  ) {
    const rehireRequired =
      rehireCheckUserId === undefined
        ? sql`false`
        : exists(
            tx
              .select({ id: users.id })
              .from(users)
              .where(
                and(
                  eq(users.id, rehireCheckUserId),
                  staffAdultCondition(),
                  hasOpenStaffDismissal(),
                ),
              ),
          );
    // Удаление роли может не блокировать строку пользователя.
    return tx
      .select({
        ...userRoleFields,
        rehireRequired: sql<boolean>`${rehireRequired}`,
      })
      .from(users_roles)
      .where(
        and(
          inArray(users_roles.user_id, userIds),
          activeRoleCondition(),
          noLoginBlockCondition(actorId),
        ),
      )
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');
  }

  private async insertRolesWithWorkingDays(
    tx: Transaction,
    userId: string,
    roles: Role[],
  ) {
    await tx
      .insert(users_roles)
      .values(roles.map((role) => ({ user_id: userId, role })));
    if (roles.includes('teacher')) {
      await tx
        .insert(teacher_working_days)
        .values(defaultTeacherWorkingDayRows(userId));
    }
  }

  private async insertUserWithRoles(
    tx: Transaction,
    data: NewUser,
    roles: Role[],
  ) {
    const user = await this.insertUser(tx, data);
    await this.insertRolesWithWorkingDays(tx, user.id, roles);
    return user;
  }

  private async insertUser(tx: Transaction, data: NewUser) {
    const [user] = await tx
      .insert(users)
      .values(data)
      .returning(userProfileFields);
    return user;
  }
}
