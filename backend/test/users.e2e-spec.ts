import { hashPassword } from '@/common/security/password.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import { type Database, DB } from '@/infrastructure/db/db.module.js';
import { users } from '@/infrastructure/db/schema/index.js';
import { type INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { type App } from 'supertest/types.js';
import { createTestApp } from './utils/create-test-app.js';
import { login } from './utils/login.js';

const DELETED_USER_EMAIL = 'user-deleted@school.test';
const USER_EMAIL = 'user-teacher@school.test';
const USER_PASSWORD = 'password';

describe('Users (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();

    const usersRepository = app.get(UsersRepository);
    await usersRepository.createWithRoles(
      {
        email: USER_EMAIL,
        password_hash: await hashPassword(USER_PASSWORD),
        name: 'userName',
        last_name: 'userLastName',
        middle_name: 'userMiddleName',
      },
      ['teacher'],
    );
  });

  afterAll(async () => {
    await app.close();
  });
  it('200, если есть jwt-токен', async () => {
    const tokens = await login(app, USER_EMAIL, USER_PASSWORD);
    const response = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);

    expect(response.body).toEqual({
      id: expect.any(String),
      email: USER_EMAIL,
      name: 'userName',
      middleName: 'userMiddleName',
      lastName: 'userLastName',
      roles: ['teacher'],
    });
  });
  it('401, если нет jwt-токена', async () => {
    await request(app.getHttpServer()).get('/users/me').expect(401);
  });
  it('401, если пользователь вошёл, но потом его удалили', async () => {
    await app.get(UsersRepository).createWithRoles(
      {
        email: DELETED_USER_EMAIL,
        password_hash: await hashPassword(USER_PASSWORD),
        name: 'name',
        last_name: 'lastName',
        middle_name: 'middleName',
      },
      ['teacher'],
    );

    const tokens = await login(app, DELETED_USER_EMAIL, USER_PASSWORD);

    const db = app.get<Database>(DB);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.email, DELETED_USER_EMAIL));

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);
  });
});
