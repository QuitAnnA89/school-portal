import { hashToken } from '@/common/security/index.js';
import {
  SessionsCleanupService,
  SessionsRepository,
} from '@/features/sessions/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  sessions,
  refresh_tokens as tokens,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { type INestApplication, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  login,
  type TestUsers,
} from './utils/index.js';

const day = 86_400_000;
const email = 'sessions-teacher@school.test';
const password = 'password';

function freezeDate() {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return Date.now();
}

function cookieHeader(response: Response) {
  const header = response.get('Set-Cookie')?.[0];
  assert(typeof header === 'string');
  expect(header).toMatch(/^refresh_token=[^;]+;/);
  return header;
}

const cookieOf = (res: Response) => cookieHeader(res).split(';')[0];
const hashOf = (cookie: string) =>
  hashToken(cookie.slice('refresh_token='.length));

describe('Сессии (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let jwt: JwtService;
  let accounts: TestUsers;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    jwt = app.get(JwtService);
    accounts = await createTestUsers(app, 'sessions');
  });

  afterAll(async () => {
    await deleteTestUsers(db, accounts);
    await app.close();
  });

  const post = (path: string) =>
    request(app.getHttpServer()).post('/auth/' + path);
  const refresh = (cookie: string) => post('refresh').set('Cookie', cookie);
  const logout = (cookie: string) => post('logout').set('Cookie', cookie);
  const logoutAll = (token: string) =>
    post('logout-all').set('Authorization', 'Bearer ' + token);
  const getMe = (token: string) =>
    request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', 'Bearer ' + token);

  const teacherProfile = () => ({
    id: accounts.teacher.id,
    email,
    login: null,
    name: 'Анна',
    middleName: 'Сергеевна',
    lastName: 'Иванова',
    roles: ['teacher'],
  });

  function accessTokenOf(body: unknown) {
    assert(body && typeof body === 'object' && 'accessToken' in body);
    assert(typeof body.accessToken === 'string');
    return body.accessToken;
  }

  function claims(body: unknown) {
    const data: unknown = jwt.verify(accessTokenOf(body));
    assert(data && typeof data === 'object' && 'sid' in data && 'sub' in data);
    assert(typeof data.sid === 'string' && typeof data.sub === 'string');
    return { sid: data.sid, sub: data.sub };
  }

  async function signIn(identifier = email) {
    const result = await login(app, identifier, password);
    return { ...result, ...claims(result) };
  }

  const session = async (sid: string) => {
    const [row] = await db
      .select({
        user: sessions.user_id,
        created: sessions.created_at,
        activity: sessions.last_activity_at,
        expires: sessions.expires_at,
        revoked: sessions.revoked_at,
      })
      .from(sessions)
      .where(eq(sessions.id, sid));
    return row;
  };

  const tokenRows = (sid: string) =>
    db
      .select({ hash: tokens.token_hash, revoked: tokens.revoked_at })
      .from(tokens)
      .where(eq(tokens.session_id, sid))
      .orderBy(tokens.revoked_at);

  it.each([false, true])(
    'сохраняет вход и срок cookie при refresh, rememberMe = %s',
    async (persistent) => {
      const start = freezeDate();
      const res = await post('login')
        .send({
          identifier: email,
          password,
          ...(persistent && { rememberMe: true }),
        })
        .expect(200);
      const { sub, sid } = claims(res.body);
      expect(sub).toBe(accounts.teacher.id);
      const before = await session(sid);
      expect(before).toEqual({
        user: sub,
        created: new Date(start),
        activity: new Date(start),
        expires: new Date(start + 30 * day),
        revoked: null,
      });

      vi.setSystemTime(start + day);
      const next = await refresh(cookieOf(res)).expect(200);
      expect(claims(next.body)).toEqual({ sub, sid });
      expect(await session(sid)).toEqual(before);
      for (const [response, days] of [
        [res, 30],
        [next, 29],
      ] as const) {
        const header = cookieHeader(response);
        if (persistent) expect(header).toContain(`Max-Age=${days * 86400};`);
        else expect(header).not.toMatch(/Max-Age=|Expires=/);
      }
    },
  );

  it('выход закрывает только один вход, его JWT перестаёт работать на обычном маршруте', async () => {
    const first = await signIn();
    const second = await signIn();
    expect(first.sid).not.toBe(second.sid);
    await post('logout').expect(204, '');
    const res = await logout(first.refreshCookie).expect(204, '');
    expect(res.get('Set-Cookie')?.[0]).toMatch(
      /^refresh_token=;.*Expires=Thu, 01 Jan 1970/,
    );
    await logout(first.refreshCookie).expect(204, '');
    expect((await session(first.sid)).revoked).toEqual(expect.any(Date));

    const denied = await getMe(first.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    await getMe(second.accessToken).expect(200, teacherProfile());

    await refresh(first.refreshCookie).expect(401, {
      statusCode: 401,
      message: 'Требуется повторный вход',
      error: 'Unauthorized',
    });
    await refresh(second.refreshCookie).expect(200);
  });

  it('отклоняет refresh без cookie и с неизвестной cookie', async () => {
    for (const req of [post('refresh'), refresh('refresh_token=unknown')]) {
      const res = await req.expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      expect(res.get('Set-Cookie')).toBeUndefined();
    }
  });

  it('при двух refresh выдаёт только один новый токен', async () => {
    const { refreshCookie, sid } = await signIn();
    const responses = await Promise.all([
      refresh(refreshCookie),
      refresh(refreshCookie),
    ]);
    const [winner, loser] = responses.sort((a, b) => a.status - b.status);
    expect([winner.status, loser.status]).toEqual([200, 409]);
    expect(winner.body).toEqual({ accessToken: expect.any(String) });
    expect(loser.body).toEqual({
      statusCode: 409,
      message: 'Токен уже обновлён',
      error: 'Conflict',
    });
    expect(loser.get('Set-Cookie')).toBeUndefined();
    const next = cookieOf(winner);
    expect(await tokenRows(sid)).toEqual([
      { hash: hashOf(refreshCookie), revoked: expect.any(Date) },
      { hash: hashOf(next), revoked: null },
    ]);
    await refresh(next).expect(200);
  });

  it('повтор через 4999 мс сохраняет окно, через 5000 мс закрывает один вход', async () => {
    const start = freezeDate();
    const first = await signIn();
    const other = await signIn();
    const rotated = await refresh(first.refreshCookie).expect(200);
    vi.setSystemTime(start + 4999);
    const conflict = await refresh(first.refreshCookie).expect(409, {
      statusCode: 409,
      message: 'Токен уже обновлён',
      error: 'Conflict',
    });
    expect(conflict.get('Set-Cookie')).toBeUndefined();
    expect((await tokenRows(first.sid))[0].revoked).toEqual(new Date(start));
    vi.setSystemTime(start + 5000);
    for (const cookie of [first.refreshCookie, cookieOf(rotated)]) {
      await refresh(cookie).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    }
    expect((await session(first.sid)).revoked).toEqual(new Date(start + 5000));
    await refresh(other.refreshCookie).expect(200);
  });

  it('истечение токена важнее повтора и не закрывает вход', async () => {
    const start = freezeDate();
    const { refreshCookie, sid } = await signIn();
    const rotated = await refresh(refreshCookie).expect(200);
    await db
      .update(tokens)
      .set({ expires_at: new Date(start + 5000) })
      .where(eq(tokens.token_hash, hashOf(refreshCookie)));
    vi.setSystemTime(start + 5000);
    await refresh(refreshCookie).expect(401, {
      statusCode: 401,
      message: 'Требуется повторный вход',
      error: 'Unauthorized',
    });
    expect((await session(sid)).revoked).toBeNull();
    await refresh(cookieOf(rotated)).expect(200);
  });

  it('откатывает погашение токена при ошибке вставки', async () => {
    const first = await signIn();
    const second = await signIn();
    const repo = app.get(SessionsRepository);
    await expect(
      repo.rotateRefreshToken(
        hashOf(first.refreshCookie),
        hashOf(second.refreshCookie),
      ),
    ).rejects.toMatchObject({ cause: { code: '23505' } });
    await refresh(first.refreshCookie).expect(200);
    await refresh(second.refreshCookie).expect(200);
  });

  it.each(['удалён', 'лишён ролей'])(
    'закрывает все входы, если пользователь %s',
    async (state) => {
      const deleted = state === 'удалён';
      const owner = await signIn(
        deleted ? 'sessions-parent@school.test' : 'sessions-admin@school.test',
      );
      if (deleted) {
        await db
          .update(users)
          .set({ deleted_at: new Date() })
          .where(eq(users.id, owner.sub));
      } else {
        const expired = await signIn('sessions-admin@school.test');
        await refresh(owner.refreshCookie).expect(200);
        await db
          .update(tokens)
          .set({ expires_at: new Date(Date.now() - day) })
          .where(eq(tokens.session_id, expired.sid));
        await db.delete(users_roles).where(eq(users_roles.user_id, owner.sub));
        // logout-all при действующей сессии, но без ролей: повторный вход, сессия не отозвана.
        const denied = await logoutAll(owner.accessToken).expect(401, {
          statusCode: 401,
          message: 'Требуется повторный вход',
          error: 'Unauthorized',
        });
        expect(denied.get('Set-Cookie')).toBeUndefined();
        expect((await session(owner.sid)).revoked).toBeNull();
        // Истечение проверяется до отзыва всех входов, а потеря ролей — до конфликта ротации.
        await refresh(expired.refreshCookie).expect(401, {
          statusCode: 401,
          message: 'Требуется повторный вход',
          error: 'Unauthorized',
        });
        expect((await session(owner.sid)).revoked).toBeNull();
      }
      await refresh(owner.refreshCookie).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      const rows = await db
        .select({ revoked: sessions.revoked_at })
        .from(sessions)
        .where(eq(sessions.user_id, owner.sub));
      expect(rows).toHaveLength(deleted ? 2 : 3);
      expect(rows.every((row) => row.revoked !== null)).toBe(true);
    },
  );

  it('на границе 30 суток отказывает в доступе со свежим JWT и в refresh по cookie', async () => {
    const start = freezeDate();
    const { sid, sub, refreshCookie } = await signIn();
    // Refresh-токен остаётся действительным дольше срока сессии, чтобы отказ давал только срок.
    await db
      .update(tokens)
      .set({ expires_at: new Date(start + 31 * day) })
      .where(eq(tokens.session_id, sid));

    // Свежий access-токен той же сессии, подписанный за минуту до границы.
    vi.setSystemTime(start + 30 * day - 60 * 1000);
    const freshAccess = jwt.sign({ sub, roles: ['teacher'], sid });
    vi.setSystemTime(start + 30 * day);

    const denied = await getMe(freshAccess).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    const refreshDenied = await refresh(refreshCookie).expect(401, {
      statusCode: 401,
      message: 'Требуется повторный вход',
      error: 'Unauthorized',
    });
    expect(refreshDenied.get('Set-Cookie')).toBeUndefined();
  });

  it('частичный индекс запрещает второй непогашенный токен сессии', async () => {
    const { sid } = await signIn();
    await expect(
      db.insert(tokens).values({
        session_id: sid,
        token_hash: hashToken('another-token'),
        expires_at: new Date(Date.now() + day),
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'refresh_tokens_one_active_per_session',
      },
    });
  });

  it('очистка удаляет закрытые и истёкшие входы, сохраняя бездействующий вход и историю', async () => {
    const cleanupService = app.get(SessionsCleanupService);
    await cleanupService.cleanup();

    const active = await signIn();
    await refresh(active.refreshCookie).expect(200);
    const history = await tokenRows(active.sid);
    const finished = await signIn();
    const rotated = await refresh(finished.refreshCookie).expect(200);
    await logout(cookieOf(rotated)).expect(204);
    const expired = await signIn();
    const idle = await signIn();
    const ago = (days: number) => new Date(Date.now() - days * day);
    await db
      .update(sessions)
      .set({
        created_at: ago(31),
        last_activity_at: ago(2),
        expires_at: ago(1),
      })
      .where(eq(sessions.id, expired.sid));
    await db
      .update(sessions)
      .set({ created_at: ago(9), last_activity_at: ago(8) })
      .where(eq(sessions.id, idle.sid));
    await db
      .update(tokens)
      .set({ expires_at: ago(1) })
      .where(eq(tokens.token_hash, hashOf(finished.refreshCookie)));
    await db.insert(tokens).values({
      session_id: active.sid,
      token_hash: hashToken('expired-history'),
      expires_at: ago(1),
      revoked_at: ago(2),
    });

    const log = vi.spyOn(Logger.prototype, 'log');
    try {
      await cleanupService.cleanup();
      await cleanupService.cleanup();
      expect(log.mock.calls).toEqual([
        ['Очистка завершена. Удалено сессий: 2, refresh-токенов: 4'],
        ['Очистка завершена. Удалено сессий: 0, refresh-токенов: 0'],
      ]);
    } finally {
      log.mockRestore();
    }
    const ids = [active.sid, finished.sid, expired.sid, idle.sid];
    const remaining = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(inArray(sessions.id, ids));
    expect(remaining.map(({ id }) => id).sort()).toEqual(
      [active.sid, idle.sid].sort(),
    );
    expect(await tokenRows(active.sid)).toEqual(history);

    // Бездействующий вход старше 7 суток сохранён: refresh даёт JWT, профиль доступен.
    const renewed = await refresh(idle.refreshCookie).expect(200);
    await getMe(accessTokenOf(renewed.body)).expect(200, teacherProfile());
  });

  it.each(['refresh', 'logout'])(
    'закрывает вход в гонке, когда первым идёт %s',
    async (first) => {
      const { sid, refreshCookie } = await signIn();
      const order = first === 'refresh' ? [refresh, logout] : [logout, refresh];
      // Освобождаем строку только после постановки обоих запросов в очередь.
      const pending = await db.transaction(async (tx) => {
        await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(eq(sessions.id, sid))
          .for('update');
        const queue: Promise<Response>[] = [];
        for (const send of order) {
          queue.push(send(refreshCookie).then((res) => res));
          await vi.waitFor(
            async () => {
              const { rows } = await tx.execute(sql`
                SELECT DISTINCT pid FROM pg_locks
                WHERE relation = 'sessions'::regclass
                  AND cardinality(pg_blocking_pids(pid)) > 0
              `);
              expect(rows).toHaveLength(queue.length);
            },
            { interval: 10, timeout: 3000 },
          );
        }
        return queue;
      });
      const [renewal, exit] = await Promise.all(
        first === 'refresh' ? pending : pending.reverse(),
      );
      expect(exit.status).toBe(204);
      expect(exit.text).toBe('');
      expect(exit.get('Set-Cookie')?.[0]?.split('; ')).toEqual(
        expect.arrayContaining([
          'refresh_token=',
          'Path=/auth',
          'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
        ]),
      );
      const failures = [await refresh(refreshCookie)];
      if (first === 'refresh') {
        expect(renewal.status).toBe(200);
        expect(renewal.body).toEqual({ accessToken: expect.any(String) });
        failures.push(await refresh(cookieOf(renewal)));
      } else {
        failures.push(renewal);
      }

      for (const res of failures) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual({
          statusCode: 401,
          message: 'Требуется повторный вход',
          error: 'Unauthorized',
        });
        expect(res.get('Set-Cookie')).toBeUndefined();
      }
      expect((await session(sid)).revoked).toEqual(expect.any(Date));
      const rows = await tokenRows(sid);
      expect(rows).toHaveLength(first === 'refresh' ? 2 : 1);
      expect(rows.every((row) => row.revoked !== null)).toBe(true);
    },
  );

  it('отклоняет logout-all без JWT, с отозванным или отсутствующим sid', async () => {
    const owner = await signIn();
    const active = await signIn();
    await logout(owner.refreshCookie).expect(204);
    const payload = { sub: owner.sub, roles: ['teacher'] };
    for (const req of [
      post('logout-all'),
      logoutAll(owner.accessToken),
      logoutAll(jwt.sign(payload)),
    ]) {
      const res = await req.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      expect(res.get('Set-Cookie')).toBeUndefined();
    }
    await refresh(active.refreshCookie).expect(200);
  });

  it('отклоняет обычный маршрут с чужим или неизвестным sid', async () => {
    const owner = await signIn();
    const other = await signIn('sessions-deputy@school.test');
    const foreign = jwt.sign({
      sub: owner.sub,
      roles: ['teacher'],
      sid: other.sid,
    });
    const unknown = jwt.sign({
      sub: owner.sub,
      roles: ['teacher'],
      sid: randomUUID(),
    });
    for (const token of [foreign, unknown]) {
      const res = await getMe(token).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      expect(res.get('Set-Cookie')).toBeUndefined();
    }
  });

  it('logout-all закрывает все входы владельца и сохраняет чужой', async () => {
    const owner = await signIn('sessions-director@school.test');
    const second = await signIn('sessions-director@school.test');
    const other = await signIn('sessions-deputy@school.test');
    const res = await logoutAll(owner.accessToken).expect(204, '');
    expect(res.get('Set-Cookie')?.[0]).toMatch(
      /^refresh_token=;.*Expires=Thu, 01 Jan 1970/,
    );
    for (const entry of [owner, second]) {
      await refresh(entry.refreshCookie).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      const denied = await getMe(entry.accessToken).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    const rows = await db
      .select({ session: sessions.revoked_at, token: tokens.revoked_at })
      .from(sessions)
      .innerJoin(tokens, eq(tokens.session_id, sessions.id))
      .where(eq(sessions.user_id, owner.sub));

    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.session && row.token)).toBe(true);
    await refresh(other.refreshCookie).expect(200);
  });
});
