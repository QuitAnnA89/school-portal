import { DB, type Database } from '@/infrastructure/db/db.module.js';
import {
  users,
  users_roles,
  type NewUser,
  type Role,
  type User,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findUserByEmail(email: string): Promise<User | undefined> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email));
    return rows.at(0);
  }

  async createWithRoles(data: NewUser, roles: Role[]): Promise<User> {
    return this.db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values(data).returning();
      await tx
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: user.id, role: role })));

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

  async findCredentialsByEmail(
    email: string,
  ): Promise<Pick<User, 'id' | 'password_hash'> | undefined> {
    const rows = await this.db
      .select({
        id: users.id,
        password_hash: users.password_hash,
      })
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deleted_at)));

    return rows.at(0);
  }

  async findActiveProfileById(
    id: string,
  ): Promise<
    | Pick<User, 'id' | 'email' | 'name' | 'middle_name' | 'last_name'>
    | undefined
  > {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        middle_name: users.middle_name,
        last_name: users.last_name,
      })
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deleted_at)));

    return rows.at(0);
  }
}
