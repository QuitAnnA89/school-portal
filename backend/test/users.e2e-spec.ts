import { hashPassword } from '@/common/security/index.js';
import { UsersRepository, UsersService } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import { users, users_roles } from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, deleteUsersByIds, login } from './utils/index.js';

const adultEmail = 'users-adult@school.test';
const studentLogin = '2orlov..m.';
const deletedLogin = 'ab';
const deletedEmail = 'users-deleted@school.test';
const password = 'password';
const newUser = { password_hash: 'hash', name: 'Тест', last_name: 'Тестов' };

describe('Пользователи (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adultId: string;
  let adultAccessToken: string;
  let studentId: string;
  let studentAccessToken: string;
  let passwordHash: string;
  const createdIds: string[] = [];

  const getMe = (token: string) =>
    request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    const repository = app.get(UsersRepository);
    passwordHash = await hashPassword(password);

    const adult = await repository.createWithRoles(
      {
        email: adultEmail,
        password_hash: passwordHash,
        name: 'Анна',
        middle_name: 'Сергеевна',
        last_name: 'Иванова',
      },
      ['teacher', 'parent'],
    );
    adultId = adult.id;
    adultAccessToken = (await login(app, adultEmail, password)).accessToken;

    const student = await repository.createWithRoles(
      {
        login: studentLogin,
        password_hash: passwordHash,
        name: 'Михаил',
        middle_name: 'Андреевич',
        last_name: 'Орлов',
      },
      ['student'],
    );
    studentId = student.id;
    studentAccessToken = (await login(app, studentLogin, password)).accessToken;

    const deletedStudent = await repository.createWithRoles(
      { ...newUser, login: deletedLogin, deleted_at: new Date() },
      ['student'],
    );
    const deletedAdult = await repository.createWithRoles(
      { ...newUser, email: deletedEmail, deleted_at: new Date() },
      ['parent'],
    );
    createdIds.push(adultId, studentId, deletedStudent.id, deletedAdult.id);
  });

  afterAll(async () => {
    await deleteUsersByIds(db, createdIds);
    await app.close();
  });

  it('возвращает точный профиль взрослого и ученика', async () => {
    const findRoles = vi.spyOn(app.get(UsersRepository), 'findActiveUserRoles');
    try {
      const adultResponse = await getMe(adultAccessToken).expect(200);
      expect(findRoles).toHaveBeenCalledTimes(1);
      const body: unknown = adultResponse.body;
      expect(body).toHaveProperty('roles.length', 2);
      expect(body).toEqual({
        id: adultId,
        email: adultEmail,
        login: null,
        name: 'Анна',
        middleName: 'Сергеевна',
        lastName: 'Иванова',
        roles: expect.arrayContaining(['teacher', 'parent']),
      });
    } finally {
      findRoles.mockRestore();
    }

    await getMe(studentAccessToken).expect(200, {
      id: studentId,
      email: null,
      login: studentLogin,
      name: 'Михаил',
      middleName: 'Андреевич',
      lastName: 'Орлов',
      roles: ['student'],
    });
  });

  it('требует входа для профиля', async () => {
    await request(app.getHttpServer()).get('/users/me').expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
  });

  it.each(['удалён', 'лишён ролей'] as const)(
    'требует повторного входа, если пользователь %s после входа',
    async (state) => {
      const repository = app.get(UsersRepository);
      const identifier =
        state === 'удалён'
          ? 'delete.soon@school.test'
          : 'roleless.soon@school.test';
      const user = await repository.createWithRoles(
        {
          email: identifier,
          password_hash: passwordHash,
          name: 'Тест',
          last_name: 'Тестов',
        },
        ['student'],
      );
      createdIds.push(user.id);
      const signedIn = await login(app, identifier, password);

      if (state === 'удалён') {
        await db
          .update(users)
          .set({ deleted_at: new Date() })
          .where(eq(users.id, user.id));
      } else {
        await db.delete(users_roles).where(eq(users_roles.user_id, user.id));
      }

      const res = await getMe(signedIn.accessToken).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      expect(res.get('Set-Cookie')).toBeUndefined();
    },
  );

  it('ищет учётные данные по email и логину и не находит удалённого', async () => {
    const usersService = app.get(UsersService);

    await expect(
      usersService.getCredentialsByIdentifier(adultEmail),
    ).resolves.toEqual({ id: adultId, password_hash: passwordHash });
    await expect(
      usersService.getCredentialsByIdentifier(studentLogin),
    ).resolves.toEqual({ id: studentId, password_hash: passwordHash });
    await expect(
      usersService.getCredentialsByIdentifier(deletedLogin),
    ).resolves.toBeUndefined();
  });

  it.each([
    [
      'оба идентификатора',
      { email: 'both@school.test', login: 'both' },
      'users_one_identifier',
    ],
    ['ни одного идентификатора', {}, 'users_one_identifier'],
    ['пустой email', { email: '' }, 'users_email_not_empty'],
    ['пустой логин', { login: '' }, 'users_login_not_empty'],
    ['заглавные буквы в логине', { login: 'Orlov.M' }, 'users_login_format'],
    ['кириллицу в логине', { login: 'орлов.м' }, 'users_login_format'],
    ['пробел в логине', { login: 'orlov m' }, 'users_login_format'],
    ['заглавную в email', { email: 'A@b.test' }, 'users_email_normalized'],
    ['табуляцию в конце email', { email: 'a@b.test\t' }, 'users_email_trimmed'],
  ] as const)('отклоняет %s', async (_label, values, constraint) => {
    const id = randomUUID();
    await expect(
      db.insert(users).values({ id, ...newUser, ...values }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
    expect(await db.$count(users, eq(users.id, id))).toBe(0);
  });

  it.each([
    ['email', deletedEmail, 'users_email_unique'],
    ['login', deletedLogin, 'users_login_unique'],
  ] as const)(
    'сохраняет уникальность %s после мягкого удаления',
    async (field, value, constraint) => {
      await expect(
        db.insert(users).values({ ...newUser, [field]: value }),
      ).rejects.toMatchObject({ cause: { code: '23505', constraint } });
      const rows = await db
        .select({ deletedAt: users.deleted_at })
        .from(users)
        .where(eq(users[field], value));
      expect(rows).toEqual([{ deletedAt: expect.any(Date) }]);
    },
  );
});
