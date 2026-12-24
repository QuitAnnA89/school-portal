import { academicYearStateFields } from '@/features/academic-years/utils/index.js';
import type { validateEnrollment } from '@/features/class-students/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  rolesEnum,
  SCHOOL_WEEKDAYS,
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
  isNull,
  or,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
import {
  lowerUserText,
  ROLE_GRANTORS,
  userNameFields,
  userNameOrder,
  userRoleFields,
  type AdultRole,
} from './utils/index.js';

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findUsers(
    search: string | undefined,
    role: Role | undefined,
    page: number,
    limit: number,
  ) {
    const hasRole = exists(
      this.db
        .select({ userId: users_roles.user_id })
        .from(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.id),
            role === undefined ? undefined : eq(users_roles.role, role),
          ),
        ),
    );
    const { matches, rank } = search ? this.getSearchExpressions(search) : {};
    const filters = and(isNull(users.deleted_at), hasRole, matches);
    const offset = (page - 1) * limit;

    return this.db.transaction(
      async (tx) => {
        const total = await tx.$count(users, filters);
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            ...this.getProfileFields(),
            roles: sql<
              Role[]
            >`array_agg(${users_roles.role}::text ORDER BY ${users_roles.role})`,
          })
          .from(users)
          .innerJoin(users_roles, eq(users_roles.user_id, users.id))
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

  async createStudentWithEnrollment(
    data: NewUser,
    enrollment: Pick<NewClassStudent, 'class_id' | 'start_date'>,
    actorId: string,
    validate: typeof validateEnrollment,
  ) {
    return this.db.transaction(async (tx) => {
      const [year] = await tx
        .select(academicYearStateFields)
        .from(academic_years)
        .innerJoin(classes, eq(classes.academic_year_id, academic_years.id))
        .where(eq(classes.id, enrollment.class_id))
        .for('share', { of: [academic_years, classes] });
      if (year === undefined) {
        return undefined;
      }

      const actorRoles = await this.lockEnrollmentActorRoles(tx, actorId);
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
        profiles.map((profile) => profile.id),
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
      if (user === undefined || userRoles.length === 0) {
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
      .where(and(eq(users.id, userId), isNull(users.deleted_at)))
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
      .where(and(eq(users.id, userId), isNull(users.deleted_at)))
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
      .where(and(eq(users[field], identifier), isNull(users.deleted_at)));

    return rows.at(0);
  }

  async findActiveProfileById(id: string) {
    const rows = await this.db
      .select(this.getProfileFields())
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deleted_at)));

    return rows.at(0);
  }

  private async lockActiveProfiles(tx: Transaction, userIds: string[]) {
    return tx
      .select(this.getProfileFields())
      .from(users)
      .where(and(inArray(users.id, userIds), isNull(users.deleted_at)))
      .orderBy(users.id)
      .for('update');
  }

  private async lockEnrollmentActorRoles(tx: Transaction, actorId: string) {
    const [actor] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, actorId), isNull(users.deleted_at)))
      .for('update');
    if (actor === undefined) {
      return [];
    }

    const roles = await this.lockRolesByUserIds(tx, [actor.id]);
    return roles.map(({ role }) => role);
  }

  private async lockRolesByUserIds(tx: Transaction, userIds: string[]) {
    // Удаление роли может не блокировать строку пользователя.
    return tx
      .select(userRoleFields)
      .from(users_roles)
      .where(inArray(users_roles.user_id, userIds))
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
      await tx.insert(teacher_working_days).values(
        SCHOOL_WEEKDAYS.map((weekday) => ({
          teacher_id: userId,
          weekday,
        })),
      );
    }
  }

  private async insertUserWithRoles(
    tx: Transaction,
    data: NewUser,
    roles: Role[],
  ) {
    const [user] = await tx
      .insert(users)
      .values(data)
      .returning(this.getProfileFields());
    await this.insertRolesWithWorkingDays(tx, user.id, roles);

    return user;
  }

  private getSearchExpressions(search: string) {
    const identifier = lowerUserText(
      sql`coalesce(${users.login}, ${users.email})`,
    );
    const searchIdentifier = lowerUserText(sql`${search}::text`);
    const name = lowerUserText(
      sql`concat_ws(' ', ${users.last_name}, ${users.name}, ${users.middle_name})`,
    );
    const searchName = lowerUserText(
      sql`${search.replace(/\s+/gu, ' ')}::text`,
    );
    const nameWords = sql`regexp_split_to_array(translate(${name}, 'ё', 'е'), '[[:space:]]+')`;
    const searchWords = sql`string_to_array(translate(${searchName}, 'ё', 'е'), ' ')`;

    return {
      matches: or(
        sql`strpos(${identifier}, ${searchIdentifier}) > 0`,
        this.getNameMatch(nameWords, searchWords, false),
      ),
      rank: sql`CASE
        WHEN ${identifier} = ${searchIdentifier}
          OR ${this.getNameMatch(nameWords, searchWords, true)} THEN 0
        ELSE 1
      END`,
    };
  }

  private getNameMatch(
    nameWords: SQLWrapper,
    searchWords: SQLWrapper,
    exact: boolean,
  ) {
    // Для «Иванов Иван» нужны два разных слова на «иван» и хотя бы одно на «иванов».
    // Поэтому для каждого префикса считаем совпадения и в ФИО, и в запросе.
    const matchesWord = exact
      ? sql`name.word = query.word`
      : sql`starts_with(name.word, query.word)`;
    const needsWord = exact
      ? sql`required.word = query.word`
      : sql`starts_with(required.word, query.word)`;

    return sql`NOT EXISTS (
      SELECT 1
      FROM unnest(${searchWords}) AS query(word)
      WHERE (SELECT count(*) FROM unnest(${nameWords}) AS name(word) WHERE ${matchesWord})
          < (SELECT count(*) FROM unnest(${searchWords}) AS required(word) WHERE ${needsWord})
    )`;
  }

  private getProfileFields() {
    return {
      ...userNameFields,
      email: users.email,
      login: users.login,
    };
  }
}
