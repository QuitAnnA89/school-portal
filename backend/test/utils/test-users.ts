import { hashPassword } from '@/common/security/index.js';
import { UsersRepository } from '@/features/users/index.js';
import type { Database } from '@/infrastructure/db/db.module.js';
import {
  type Role,
  sessions,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { login } from './login.js';

export type TestUsers = Record<Role, { id: string; accessToken: string }>;

export async function createTestUsers(
  app: INestApplication<App>,
  prefix: string,
): Promise<TestUsers> {
  const repository = app.get(UsersRepository);
  const password = 'password';
  const passwordHash = await hashPassword(password);
  const loginPrefix = prefix.replaceAll('-', '.');

  const createAndLogin = async (
    role: Role,
    name: string,
    lastName: string,
    middleName?: string,
  ) => {
    const identifier =
      role === 'student'
        ? `${loginPrefix}.student`
        : `${prefix}-${role}@school.test`;
    const user = await repository.createWithRoles(
      {
        ...(role === 'student' ? { login: identifier } : { email: identifier }),
        password_hash: passwordHash,
        name,
        last_name: lastName,
        middle_name: middleName,
      },
      [role],
    );
    const { accessToken } = await login(app, identifier, password);
    return { id: user.id, accessToken };
  };

  return {
    teacher: await createAndLogin('teacher', 'Анна', 'Иванова', 'Сергеевна'),
    student: await createAndLogin('student', 'Максим', 'Сидоров'),
    director: await createAndLogin('director', 'Павел', 'Орлов'),
    deputy: await createAndLogin('deputy', 'Ольга', 'Смирнова'),
    admin: await createAndLogin('admin', 'Сергей', 'Никитин'),
    parent: await createAndLogin('parent', 'Мария', 'Петрова', 'Ивановна'),
  };
}

export async function deleteUsersByIds(
  db: Database,
  ids: string[],
): Promise<void> {
  await db.delete(sessions).where(inArray(sessions.user_id, ids));
  await db.delete(users_roles).where(inArray(users_roles.user_id, ids));
  await db.delete(users).where(inArray(users.id, ids));
}

export async function deleteTestUsers(db: Database, testUsers: TestUsers) {
  await deleteUsersByIds(
    db,
    Object.values(testUsers).map(({ id }) => id),
  );
}
