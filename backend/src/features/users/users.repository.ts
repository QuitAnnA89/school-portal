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
import { and, eq, isNull, sql } from 'drizzle-orm';

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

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
