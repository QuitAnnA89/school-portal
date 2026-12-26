import { hashPassword } from '@/common/security/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  password_changes,
  refresh_tokens,
  sessions,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  deleteUsersByIds,
  getPassword,
  getPasswordHistory,
  getPasswordState,
  getSignIns,
  lockUsers,
  login,
  rejectTableWrites,
  revokedSignIns,
  runInLockQueue,
} from './utils/index.js';

const currentPassword = 'old-password';
const clearedRefreshCookie = /^refresh_token=;.*Expires=Thu, 01 Jan 1970/;

describe('Смена пароля (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let passwordHash: string;
  const createdUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const changePassword = (body: object, accessToken?: string) => {
    const pending = http().post('/auth/change-password').send(body);
    return accessToken
      ? pending.set('Authorization', `Bearer ${accessToken}`)
      : pending;
  };
  const postLogin = (identifier: string, password: string) =>
    http().post('/auth/login').send({ identifier, password });
  const getProfile = (accessToken: string) =>
    http().get('/users/me').set('Authorization', `Bearer ${accessToken}`);
  const refresh = (cookie: string) =>
    http().post('/auth/refresh').set('Cookie', cookie);
  const seedUser = async (
    label: string,
    {
      role = 'student',
      password = currentPassword,
      isTemporary = true,
    }: {
      role?: 'student' | 'parent';
      password?: string;
      isTemporary?: boolean;
    } = {},
  ) => {
    const isStudent = role === 'student';
    const identifier = isStudent
      ? `passwords.${label}`
      : `passwords-${label}@school.test`;
    const account = await app.get(UsersRepository).createWithRoles(
      {
        ...(isStudent ? { login: identifier } : { email: identifier }),
        name: 'Максим',
        last_name: 'Сидоров',
        password_hash:
          password === currentPassword
            ? passwordHash
            : await hashPassword(password),
        password_is_temporary: isTemporary,
      },
      [role],
    );
    createdUserIds.push(account.id);
    return { userId: account.id, identifier };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    passwordHash = await hashPassword(currentPassword);
  });

  afterAll(async () => {
    try {
      await db
        .delete(password_changes)
        .where(inArray(password_changes.user_id, createdUserIds));
      await deleteUsersByIds(db, createdUserIds);
    } finally {
      await app.close();
    }
  });

  it('меняет временный пароль ученика и завершает все его сеансы', async () => {
    const { userId, identifier } = await seedUser('owner');
    const other = await seedUser('other');
    const owner = await login(app, identifier, currentPassword);
    const second = await login(app, identifier, currentPassword);
    await login(app, other.identifier, currentPassword);
    const signIns = await getSignIns(db, userId);
    const otherSignIns = await getSignIns(db, other.userId);
    expect(signIns).toHaveLength(2);
    expect(otherSignIns).toHaveLength(1);

    const newPassword = ` ${'n'.repeat(62)} `;
    const changed = await changePassword(
      { currentPassword, newPassword },
      owner.accessToken,
    )
      .set('Cookie', owner.refreshCookie)
      .expect(204, '');
    expect(changed.get('Set-Cookie')?.[0]).toMatch(clearedRefreshCookie);
    expect(await getPassword(db, userId)).toEqual([
      { hash: expect.stringMatching(/^\$argon2/), isTemporary: false },
    ]);
    expect(await getPasswordHistory(db, userId)).toEqual([
      {
        id: expect.any(String),
        user_id: userId,
        changed_by: userId,
        changed_at: expect.any(Date),
      },
    ]);
    expect(await getSignIns(db, userId)).toEqual(revokedSignIns(signIns));
    expect(await getSignIns(db, other.userId)).toEqual(otherSignIns);

    for (const entry of [owner, second]) {
      await getProfile(entry.accessToken).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      await refresh(entry.refreshCookie).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    }
    const denied = await postLogin(identifier, currentPassword).expect(401, {
      statusCode: 401,
      message: 'Неверный логин или пароль',
      error: 'Unauthorized',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    await login(app, identifier, newPassword);
  });

  it('требует access-токен даже при действующей refresh-cookie', async () => {
    const { userId, identifier } = await seedUser('anonymous');
    const { refreshCookie } = await login(app, identifier, currentPassword);
    const before = await getPasswordState(db, userId);
    const denied = await changePassword({
      currentPassword,
      newPassword: 'new-password',
    })
      .set('Cookie', refreshCookie)
      .expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, userId)).toEqual(before);
  });

  it('проверяет обязательность, типы, длину и поля тела запроса', async () => {
    const { userId, identifier } = await seedUser('validation');
    const { accessToken } = await login(app, identifier, currentPassword);
    const before = await getPasswordState(db, userId);
    for (const [body, message] of [
      [
        {},
        [
          'currentPassword must be shorter than or equal to 64 characters',
          'currentPassword should not be empty',
          'currentPassword must be a string',
          'newPassword must be longer than or equal to 8 characters',
          'newPassword must be a string',
        ],
      ],
      [
        { currentPassword: null, newPassword: 12345678 },
        [
          'currentPassword must be shorter than or equal to 64 characters',
          'currentPassword should not be empty',
          'currentPassword must be a string',
          'newPassword must be longer than or equal to 8 and shorter than or equal to 64 characters',
          'newPassword must be a string',
        ],
      ],
      [
        { currentPassword: '', newPassword: 'n'.repeat(7) },
        [
          'currentPassword should not be empty',
          'newPassword must be longer than or equal to 8 characters',
        ],
      ],
      [
        { currentPassword: 'o'.repeat(65), newPassword: 'n'.repeat(65) },
        [
          'currentPassword must be shorter than or equal to 64 characters',
          'newPassword must be shorter than or equal to 64 characters',
        ],
      ],
      [
        { currentPassword, newPassword: 'new-password', constructor: 'extra' },
        ['property constructor should not exist'],
      ],
      [[], 'Тело запроса должно быть объектом'],
    ] as const) {
      const denied = await changePassword(body, accessToken).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getPasswordState(db, userId)).toEqual(before);
  });

  it('проверяет текущий пароль перед сравнением с новым', async () => {
    const { userId, identifier } = await seedUser('mismatch');
    const { accessToken } = await login(app, identifier, currentPassword);
    const before = await getPasswordState(db, userId);
    const wrongPassword = await changePassword(
      { currentPassword: 'wrong-password', newPassword: 'wrong-password' },
      accessToken,
    ).expect(400, {
      statusCode: 400,
      message: 'Неверный текущий пароль',
      error: 'Bad Request',
    });
    const samePassword = await changePassword(
      { currentPassword, newPassword: currentPassword },
      accessToken,
    ).expect(400, {
      statusCode: 400,
      message: 'Новый пароль должен отличаться от текущего',
      error: 'Bad Request',
    });
    expect(wrongPassword.get('Set-Cookie')).toBeUndefined();
    expect(samePassword.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, userId)).toEqual(before);
  });

  it('откатывает смену пароля при отказе записи в историю', async () => {
    const { userId, identifier } = await seedUser('rollback');
    const { accessToken } = await login(app, identifier, currentPassword);
    const before = await getPasswordState(db, userId);
    await rejectTableWrites(
      db,
      password_changes,
      'password_changes_test_reject_insert',
      eq(password_changes.user_id, userId),
    );

    const denied = await changePassword(
      { currentPassword, newPassword: 'new-password' },
      accessToken,
    ).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, userId)).toEqual(before);
  });

  it('ограничивает смену пароля по пользователю и сохраняет данные при отказе', async () => {
    const { userId, identifier } = await seedUser('limited');
    const { accessToken } = await login(app, identifier, currentPassword);
    const before = await getPasswordState(db, userId);
    const limits = app.get(RequestLimitsService);
    for (let attempt = 0; attempt < 9; attempt += 1) {
      limits.assertChangePassword(userId);
    }

    await changePassword(
      { currentPassword: 'wrong-password', newPassword: 'new-password' },
      accessToken,
    ).expect(400);
    const denied = await changePassword(
      { currentPassword, newPassword: 'new-password' },
      accessToken,
    ).expect(429, {
      statusCode: 429,
      message: 'Слишком много запросов. Повторите через минуту.',
    });

    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, userId)).toEqual(before);
  });

  it('применяет только первую из двух одновременных смен пароля', async () => {
    const oldPassword = 'x';
    const { userId, identifier } = await seedUser('concurrent', {
      role: 'parent',
      password: oldPassword,
      isTemporary: false,
    });
    const first = await login(app, identifier, oldPassword);
    const second = await login(app, identifier, oldPassword);
    const signIns = await getSignIns(db, userId);
    const newPassword = 'new-pass';
    const [changed, denied] = await runInLockQueue(db, lockUsers(userId), [
      changePassword(
        { currentPassword: oldPassword, newPassword },
        first.accessToken,
      ).expect(204, ''),
      changePassword(
        { currentPassword: oldPassword, newPassword: 'other-password' },
        second.accessToken,
      )
        .expect('Content-Type', /json/)
        .expect(401, {
          statusCode: 401,
          message: 'Требуется авторизация',
          error: 'Unauthorized',
        }),
    ]);
    expect(changed.get('Set-Cookie')?.[0]).toMatch(clearedRefreshCookie);
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordHistory(db, userId)).toMatchObject([
      { user_id: userId, changed_by: userId },
    ]);
    expect(await getSignIns(db, userId)).toEqual(revokedSignIns(signIns));
    await login(app, identifier, newPassword);
  }, 10_000);

  it('не создаёт сеанс по старому хешу после одновременной смены пароля', async () => {
    const { userId, identifier } = await seedUser('loginrace');
    const { accessToken } = await login(app, identifier, currentPassword);
    const signIns = await getSignIns(db, userId);
    const newPassword = 'new-password';
    const [changed, denied] = await runInLockQueue(db, lockUsers(userId), [
      changePassword({ currentPassword, newPassword }, accessToken).expect(
        204,
        '',
      ),
      postLogin(identifier, currentPassword)
        .expect('Content-Type', /json/)
        .expect(401, {
          statusCode: 401,
          message: 'Неверный логин или пароль',
          error: 'Unauthorized',
        }),
    ]);
    expect(changed.get('Set-Cookie')?.[0]).toMatch(clearedRefreshCookie);
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordHistory(db, userId)).toMatchObject([
      { user_id: userId, changed_by: userId },
    ]);
    expect(await getSignIns(db, userId)).toEqual(revokedSignIns(signIns));
    await login(app, identifier, newPassword);
  }, 10_000);

  it('повторно проверяет именно запрашивающий сеанс после отзыва под блокировкой', async () => {
    const { userId, identifier } = await seedUser('revoked');
    const { accessToken } = await login(app, identifier, currentPassword);
    const [{ sessionId }] = await getSignIns(db, userId);
    await login(app, identifier, currentPassword);
    const [password, history, signIns] = await getPasswordState(db, userId);
    const revokedAt = new Date();
    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await lockUsers(userId)(tx);
        await tx
          .update(sessions)
          .set({ revoked_at: revokedAt })
          .where(eq(sessions.id, sessionId));
        await tx
          .update(refresh_tokens)
          .set({ revoked_at: revokedAt })
          .where(eq(refresh_tokens.session_id, sessionId));
      },
      [
        changePassword(
          { currentPassword, newPassword: 'new-password' },
          accessToken,
        )
          .expect('Content-Type', /json/)
          .expect(401, {
            statusCode: 401,
            message: 'Требуется авторизация',
            error: 'Unauthorized',
          }),
      ],
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, userId)).toEqual([
      password,
      history,
      signIns.map((entry) =>
        entry.sessionId === sessionId
          ? {
              ...entry,
              sessionRevokedAt: revokedAt,
              refreshRevokedAt: revokedAt,
            }
          : entry,
      ),
    ]);
  }, 10_000);
});
