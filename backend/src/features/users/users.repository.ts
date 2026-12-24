import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  SCHOOL_WEEKDAYS,
  teacher_working_days,
  users,
  users_roles,
  type NewUser,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, exists, isNull, or, sql, type SQLWrapper } from 'drizzle-orm';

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
          .orderBy(
            ...(rank ? [rank] : []),
            sql`${this.lower(users.last_name)} COLLATE pg_catalog."ru-x-icu"`,
            sql`${this.lower(users.name)} COLLATE pg_catalog."ru-x-icu"`,
            sql`${this.lower(users.middle_name)} COLLATE pg_catalog."ru-x-icu" NULLS LAST`,
            users.id,
          )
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
      const [user] = await tx
        .insert(users)
        .values(data)
        .returning(this.getProfileFields());
      await tx
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: user.id, role: role })));
      if (roles.includes('teacher')) {
        await tx.insert(teacher_working_days).values(
          SCHOOL_WEEKDAYS.map((weekday) => ({
            teacher_id: user.id,
            weekday,
          })),
        );
      }

      return user;
    });
  }

  async findActiveUserRoles(userId: string): Promise<Role[]> {
    const rows = await this.db
      .select({ role: users_roles.role })
      .from(users_roles)
      .innerJoin(users, eq(users_roles.user_id, users.id))
      .where(and(eq(users.id, userId), isNull(users.deleted_at)));

    return rows.map((row) => row.role);
  }

  async findActiveUserNameAndRoles(userId: string) {
    return this.db
      .select({
        id: users.id,
        name: users.name,
        last_name: users.last_name,
        middle_name: users.middle_name,
        role: users_roles.role,
      })
      .from(users)
      .innerJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(and(eq(users.id, userId), isNull(users.deleted_at)));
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

  private getSearchExpressions(search: string) {
    const identifier = this.lower(
      sql`coalesce(${users.login}, ${users.email})`,
    );
    const searchIdentifier = this.lower(sql`${search}::text`);
    const name = this.lower(
      sql`concat_ws(' ', ${users.last_name}, ${users.name}, ${users.middle_name})`,
    );
    const searchName = this.lower(sql`${search.replace(/\s+/gu, ' ')}::text`);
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

  private lower(value: SQLWrapper) {
    return sql`lower(${value} COLLATE pg_catalog.pg_unicode_fast)`;
  }

  private getProfileFields() {
    return {
      id: users.id,
      email: users.email,
      login: users.login,
      name: users.name,
      middle_name: users.middle_name,
      last_name: users.last_name,
    };
  }
}
