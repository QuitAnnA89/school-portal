import { hashPassword } from '@/common/security/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import { sessions, users } from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, deleteUsersByIds } from './utils/index.js';

const email = 'auth-user@school.test';
const studentLogin = 'auth.student';
const deletedUserEmail = 'auth-deleted@school.test';
const rolelessLogin = 'auth.roleless';
const limitedLogin = 'auth.limited';
const password =
  ' PassWord 01234567890123456789012345678901234567890123456789012 ';

describe('Аутентификация (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const createdUserIds: string[] = [];

  const postLogin = (body: object) =>
    request(app.getHttpServer()).post('/auth/login').send(body);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);

    const usersRepository = app.get(UsersRepository);
    const profile = {
      password_hash: await hashPassword(password),
      name: 'Иван',
      last_name: 'Иванов',
    };
    const activeUser = await usersRepository.createWithRoles(
      { ...profile, email },
      ['teacher'],
    );
    const student = await usersRepository.createWithRoles(
      { ...profile, login: studentLogin },
      ['student'],
    );
    const limited = await usersRepository.createWithRoles(
      { ...profile, login: limitedLogin },
      ['student'],
    );
    const deletedUser = await usersRepository.createWithRoles(
      { ...profile, email: deletedUserEmail, deleted_at: new Date() },
      ['teacher'],
    );
    const [rolelessUser] = await db
      .insert(users)
      .values({ ...profile, login: rolelessLogin })
      .returning({ id: users.id });

    createdUserIds.push(
      activeUser.id,
      student.id,
      limited.id,
      deletedUser.id,
      rolelessUser.id,
    );
  });

  afterAll(async () => {
    await deleteUsersByIds(db, createdUserIds);
    await app.close();
  });

  it.each([
    ['почте', ' Auth-User@School.Test '],
    ['школьному логину', ' AUTH.STUDENT '],
  ] as const)(
    'выдаёт accessToken и ставит безопасную cookie refresh_token при входе по %s',
    async (_label, identifier) => {
      const response = await postLogin({ identifier, password }).expect(200);

      expect(response.body).toEqual({ accessToken: expect.any(String) });

      const cookie = response.get('Set-Cookie')?.[0];
      expect(cookie).toContain('refresh_token=');
      expect(cookie?.split('; ')).toEqual(
        expect.arrayContaining(['Path=/auth', 'HttpOnly', 'SameSite=Strict']),
      );
    },
  );

  it.each(['   ', 'bad@', 'orlov m', 123])(
    'отклоняет некорректный identifier %j без установки cookie',
    async (identifier) => {
      const response = await postLogin({ identifier, password }).expect(400, {
        statusCode: 400,
        message: ['identifier must be a school login or an email'],
        error: 'Bad Request',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    },
  );

  it.each([
    [
      'старое поле email вместо identifier',
      { email, password },
      [
        'property email should not exist',
        'identifier must be a school login or an email',
      ],
    ],
    [
      'лишнее поле email вместе с identifier',
      { identifier: studentLogin, email, password },
      ['property email should not exist'],
    ],
    [
      'пустой пароль',
      { identifier: studentLogin, password: '' },
      ['password should not be empty'],
    ],
    [
      'нестроковый пароль',
      { identifier: studentLogin, password: 123 },
      [
        'password must be shorter than or equal to 64 characters',
        'password must be a string',
      ],
    ],
    [
      'пароль длиной 65 символов',
      { identifier: studentLogin, password: 'a'.repeat(65) },
      ['password must be shorter than or equal to 64 characters'],
    ],
  ] as const)(
    'возвращает 400 при попытке входа: %s',
    async (_label, body, messages) => {
      const response = await postLogin(body).expect(400, {
        statusCode: 400,
        message: [...messages],
        error: 'Bad Request',
      });

      expect(response.get('Set-Cookie')).toBeUndefined();
    },
  );

  it.each([null, 0, 'false', 'true'])(
    'возвращает 400 без cookie при rememberMe = %j',
    async (rememberMe) => {
      const response = await postLogin({
        identifier: studentLogin,
        password,
        rememberMe,
      }).expect(400, {
        statusCode: 400,
        message: ['rememberMe must be a boolean value'],
        error: 'Bad Request',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    },
  );

  it.each([
    ['неизвестный пользователь', 'unknown.login', password],
    ['удалённый пользователь', deletedUserEmail, password],
    ['неверный пароль', email, password.trim().toLowerCase()],
    ['пользователь без ролей', rolelessLogin, password],
  ] as const)(
    'возвращает 401 без cookie и новых сессий: %s',
    async (_label, identifier, attemptPassword) => {
      const sessionsBefore = await db.$count(
        sessions,
        inArray(sessions.user_id, createdUserIds),
      );

      const response = await postLogin({
        identifier,
        password: attemptPassword,
      }).expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });

      expect(response.get('Set-Cookie')).toBeUndefined();
      expect(
        await db.$count(sessions, inArray(sessions.user_id, createdUserIds)),
      ).toBe(sessionsBefore);
    },
  );

  it('после десяти попыток отклоняет вход без сеанса и не доверяет X-Forwarded-For', async () => {
    const sessionFilter = inArray(sessions.user_id, createdUserIds);
    const before = await db.$count(sessions, sessionFilter);
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const identifier =
        attempt % 2 === 0 ? ` ${limitedLogin.toUpperCase()} ` : limitedLogin;
      await postLogin({ identifier, password: 'wrong-password' })
        .set('X-Forwarded-For', `192.0.2.${attempt}`)
        .expect(401);
    }

    const denied = await postLogin({ identifier: limitedLogin, password })
      .set('X-Forwarded-For', '192.0.2.11')
      .expect(429, {
        statusCode: 429,
        message: 'Слишком много запросов. Повторите через минуту.',
      });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await db.$count(sessions, sessionFilter)).toBe(before);
  });
});
