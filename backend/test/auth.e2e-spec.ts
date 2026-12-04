import { hashPassword } from '@/common/security/password.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { type App } from 'supertest/types.js';
import { createTestApp } from './utils/create-test-app.js';
import { login } from './utils/login.js';

const DELETED_USER_EMAIL = 'auth-deleted@school.test';
const USER_EMAIL = 'auth-user@school.test';
const USER_PASSWORD = 'password';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();

    const usersRepository = app.get(UsersRepository);
    const passwordHash = await hashPassword(USER_PASSWORD);
    await usersRepository.createWithRoles(
      {
        email: USER_EMAIL,
        password_hash: passwordHash,
        name: 'name',
        last_name: 'lastName',
        middle_name: 'middleName',
      },
      ['teacher'],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('400, если тело логина пустое', async () => {
    await request(app.getHttpServer()).post('/auth/login').send({}).expect(400);
  });
  it('200 и accessToken в теле', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: USER_EMAIL, password: USER_PASSWORD })
      .expect(200);

    expect(response.body).toEqual({ accessToken: expect.any(String) });
  });
  it('логин ставит cookie refresh_token с безопасными флагами', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: USER_EMAIL, password: USER_PASSWORD })
      .expect(200);
    const cookie = response.get('Set-Cookie')?.[0];

    expect(cookie).toContain('refresh_token=');
    expect(cookie?.split('; ')).toEqual(
      expect.arrayContaining(['Path=/auth', 'HttpOnly', 'SameSite=Strict']),
    );
  });
  it('refresh: ротация', async () => {
    const tokens = await login(app, USER_EMAIL, USER_PASSWORD);
    const response = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', tokens.refreshCookie)
      .expect(200);

    expect(response.body).toEqual({
      accessToken: expect.any(String),
    });
    const cookie = response.get('Set-Cookie')?.[0];
    expect(cookie).toContain('refresh_token=');
    expect(cookie?.split('; ')[0]).not.toBe(tokens.refreshCookie);
  });
  it('401, если refresh без cookie', async () => {
    await request(app.getHttpServer()).post('/auth/refresh').expect(401);
  });
  it('401, если неверный пароль', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: USER_EMAIL, password: 'wrong-password' })
      .expect(401);

    expect(response.body).toEqual({
      error: 'Unauthorized',
      message: 'Неверный email или пароль',
      statusCode: 401,
    });
    expect(response.get('Set-Cookie')).toBeUndefined();
  });
  it('204, logout без удаления куки', async () => {
    await request(app.getHttpServer()).post('/auth/logout').expect(204);
  });
  it('204,logout с удалением cookie', async () => {
    const tokens = await login(app, USER_EMAIL, USER_PASSWORD);
    const logoutResponse = await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Cookie', tokens.refreshCookie)
      .expect(204);
    const cookie = logoutResponse.get('Set-Cookie')?.[0];

    expect(cookie?.split('; ')).toEqual(
      expect.arrayContaining([
        'Path=/auth',
        'refresh_token=',
        'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      ]),
    );
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', tokens.refreshCookie)
      .expect(401);
  });
  it('кража: старая cookie второй раз 401, и новая после этого тоже мертва', async () => {
    const tokens = await login(app, USER_EMAIL, USER_PASSWORD);

    const refreshResponse = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', tokens.refreshCookie)
      .expect(200);

    const cookieB = refreshResponse.get('Set-Cookie')?.[0]?.split('; ')[0];
    if (cookieB === undefined) {
      throw new Error('refresh не выдал новую cookie');
    }

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', tokens.refreshCookie)
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', cookieB)
      .expect(401);
  });
  it('гонка: два refresh одновременно с одной cookie один 200, другой 401', async () => {
    const tokens = await login(app, USER_EMAIL, USER_PASSWORD);

    const responses = await Promise.all([
      request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', tokens.refreshCookie),
      request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', tokens.refreshCookie),
    ]);
    const statuses = responses.map((response) => response.status);
    expect(statuses).toEqual(expect.arrayContaining([200, 401]));
  });
  it('401, если пользователь удалён', async () => {
    const usersRepository = app.get(UsersRepository);
    await usersRepository.createWithRoles(
      {
        email: DELETED_USER_EMAIL,
        password_hash: await hashPassword(USER_PASSWORD),
        name: 'name',
        last_name: 'lastName',
        middle_name: 'middleName',
        deleted_at: new Date(),
      },
      ['teacher'],
    );

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: DELETED_USER_EMAIL, password: USER_PASSWORD })
      .expect(401);
  });
});
