import { hashPassword } from '@/common/security/index.js';
import { EmailJobsService } from '@/features/email-jobs/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  email_jobs,
  type NewEmailJob,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { type SmtpResult, SmtpService } from '@/infrastructure/smtp/index.js';
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, type MockInstance, onTestFinished, vi } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteUsersByIds,
  login,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const path = '/email-jobs';
const prefix = 'email-jobs';
const password = 'school-password';

async function createAppWithoutEmailSchedule() {
  const app = await createTestApp();
  const scheduler = app.get(SchedulerRegistry);
  if (scheduler.getCronJobs().has('email-jobs')) {
    scheduler.deleteCronJob('email-jobs');
  }
  return app;
}

function readAcceptedId(response: Response) {
  expect(response.get('Set-Cookie')).toBeUndefined();
  const body: unknown = response.body;
  expect(body).toEqual({ id: expect.any(String) });
  assert(
    typeof body === 'object' &&
      body !== null &&
      'id' in body &&
      typeof body.id === 'string',
  );
  return body.id;
}

function deferred<T>() {
  const operation: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    operation.resolve = resolve;
  });
  assert(operation.resolve !== undefined);
  return { promise, resolve: operation.resolve };
}

describe('Очередь почтовых заданий (e2e)', () => {
  let app: INestApplication<App>;
  let secondApp: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let processor: EmailJobsService;
  let secondProcessor: EmailJobsService;
  let passwordHash: string;
  let smtpEnabled = false;
  let send: MockInstance<SmtpService['send']>;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const enqueueTestEmail = (accessToken = actors.admin.accessToken) =>
    http().post(`${path}/test`).set('Authorization', `Bearer ${accessToken}`);
  const getJobs = () =>
    http().get(path).set('Authorization', `Bearer ${actors.admin.accessToken}`);
  const retry = (id: string, accessToken = actors.admin.accessToken) =>
    http()
      .post(`${path}/${id}/retry`)
      .set('Authorization', `Bearer ${accessToken}`);
  const allUserIds = () => [
    ...Object.values(actors).map(({ id }) => id),
    ...extraUserIds,
  ];
  const seedJobs = (...jobs: Partial<NewEmailJob>[]) =>
    db
      .insert(email_jobs)
      .values(
        jobs.map((job) => ({
          user_id: actors.admin.id,
          next_attempt_at: sql`statement_timestamp()`,
          ...job,
        })),
      )
      .returning({ id: email_jobs.id });
  const seedAdmin = async (label: string, hasEmail = true) => {
    const identifier = hasEmail
      ? `${prefix}-${label}@school.test`
      : `email.jobs.${label}`;
    const [user] = await db
      .insert(users)
      .values({
        ...(hasEmail ? { email: identifier } : { login: identifier }),
        password_hash: passwordHash,
        name: 'Ирина',
        last_name: 'Павлова',
      })
      .returning({ id: users.id });
    extraUserIds.push(user.id);
    await db.insert(users_roles).values({ user_id: user.id, role: 'admin' });
    return { id: user.id, identifier };
  };
  const getJob = async (id: string) => {
    const [job] = await db
      .select({
        id: email_jobs.id,
        kind: email_jobs.kind,
        userId: email_jobs.user_id,
        status: email_jobs.status,
        attempts: email_jobs.attempts,
        createdAt: email_jobs.created_at,
        nextAttemptAt: email_jobs.next_attempt_at,
        expiresAt: email_jobs.expires_at,
        sentAt: email_jobs.sent_at,
        errorCode: email_jobs.error_code,
        leaseId: email_jobs.lease_id,
        leaseUntil: email_jobs.lease_until,
      })
      .from(email_jobs)
      .where(eq(email_jobs.id, id));
    assert(job, `Задание ${id} должно существовать`);
    return job;
  };
  const databaseTime = async () => {
    const {
      rows: [{ millis }],
    } = await db.execute<{ millis: number }>(
      sql`SELECT (EXTRACT(EPOCH FROM statement_timestamp()) * 1000)::float8 AS millis`,
    );
    return Math.floor(millis);
  };
  const pauseNextSend = () => {
    const entered = deferred<string>();
    const outcome = deferred<SmtpResult>();
    send.mockImplementationOnce(({ messageId }) => {
      entered.resolve(messageId);
      return outcome.promise;
    });
    onTestFinished(() => {
      entered.resolve('');
      outcome.resolve('temporary');
    });
    return { entered: entered.promise, finish: outcome.resolve };
  };

  beforeAll(async () => {
    vi.stubEnv('SMTP_ENABLED', 'false');
    vi.spyOn(SmtpService.prototype, 'enabled', 'get').mockImplementation(
      () => smtpEnabled,
    );
    send = vi.spyOn(SmtpService.prototype, 'send').mockResolvedValue('sent');
    app = await createAppWithoutEmailSchedule();
    secondApp = await createAppWithoutEmailSchedule();
    db = app.get<Database>(DB);
    processor = app.get(EmailJobsService);
    secondProcessor = secondApp.get(EmailJobsService);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
  });

  beforeEach(() => {
    smtpEnabled = true;
    send.mockReset().mockResolvedValue('sent');
  });

  afterEach(async () => {
    // Список и обработчик читают очередь целиком, поэтому задания каждого сценария изолированы.
    await db
      .delete(email_jobs)
      .where(inArray(email_jobs.user_id, allUserIds()));
  });

  afterAll(async () => {
    try {
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, extraUserIds));
      await deleteUsersByIds(db, allUserIds());
    } finally {
      await Promise.all([app.close(), secondApp.close()]);
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('ставит тестовое письмо в очередь и отправляет его только на адрес администратора', async () => {
    const id = readAcceptedId(await enqueueTestEmail().expect(202));
    const pending = await getJob(id);
    expect(pending).toMatchObject({
      kind: 'test',
      userId: actors.admin.id,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: expect.any(Date),
      sentAt: null,
      errorCode: null,
      leaseId: null,
      leaseUntil: null,
    });
    expect(pending.expiresAt.getTime() - pending.createdAt.getTime()).toBe(
      15 * 60_000,
    );
    expect(send).not.toHaveBeenCalled();

    await processor.processPending();

    expect(send).toHaveBeenCalledExactlyOnceWith({
      to: `${prefix}-admin@school.test`,
      subject: 'Проверка почты школьного портала',
      text: 'Это тестовое письмо школьного портала.',
      messageId: id,
    });
    const sent = await getJob(id);
    assert(sent.sentAt instanceof Date);
    expect(sent).toEqual({
      ...pending,
      status: 'sent',
      attempts: 1,
      nextAttemptAt: null,
      sentAt: sent.sentAt,
    });
    await getJobs().expect(200, {
      items: [
        {
          id,
          kind: 'test',
          status: 'sent',
          attempts: 1,
          createdAt: sent.createdAt.toISOString(),
          nextAttemptAt: null,
          expiresAt: sent.expiresAt.toISOString(),
          sentAt: sent.sentAt.toISOString(),
          errorCode: null,
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
  });

  it('требует входа и роли администратора на трёх маршрутах', async () => {
    const [{ id }] = await seedJobs({});
    const before = await getJob(id);
    for (const pending of [
      http().get(path),
      http().post(`${path}/test`),
      http().post(`${path}/${id}/retry`),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    const director = `Bearer ${actors.director.accessToken}`;
    for (const pending of [
      http().get(path).set('Authorization', director),
      enqueueTestEmail(actors.director.accessToken),
      retry(id, actors.director.accessToken),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getJob(id)).toEqual(before);
    expect(await db.$count(email_jobs)).toBe(1);
  });

  it('отклоняет чужой адрес и текст, неверный UUID и параметры списка', async () => {
    const [{ id }] = await seedJobs({
      status: 'failed',
      attempts: 1,
      next_attempt_at: null,
      error_code: 'permanent',
    });
    const before = await getJob(id);
    for (const pending of [
      enqueueTestEmail().send({
        to: 'recipient@school.test',
        text: 'Чужой текст',
      }),
      retry(id).send({ to: 'recipient@school.test' }),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: 'Тело запроса должно быть пустым',
        error: 'Bad Request',
      });
    }
    await retry('not-a-uuid').expect(400, {
      statusCode: 400,
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
    });
    await getJobs()
      .query({ recipient: 'recipient@school.test' })
      .expect(400, {
        statusCode: 400,
        message: ['property recipient should not exist'],
        error: 'Bad Request',
      });
    await getJobs()
      .query({ page: 0, limit: 101, status: 'unknown' })
      .expect(400, {
        statusCode: 400,
        message: [
          'status must be one of the following values: pending, processing, sent, failed, cancelled',
          'page must not be less than 1',
          'limit must not be greater than 100',
        ],
        error: 'Bad Request',
      });
    await getJobs()
      .query({ page: '1e2' })
      .expect(400, {
        statusCode: 400,
        message: [
          'page must be an integer number',
          'page must not be less than 1',
          'page must not be greater than 2147483647',
        ],
        error: 'Bad Request',
      });
    expect(await getJob(id)).toEqual(before);
    expect(await db.$count(email_jobs)).toBe(1);
  });

  it('при отключённом SMTP показывает страницы очереди и не пишет в неё', async () => {
    const baseTime = new Date(Date.now() - 3000);
    const older = new Date(baseTime.getTime() - 1000);
    const failed = {
      status: 'failed',
      attempts: 2,
      next_attempt_at: null,
      error_code: 'permanent',
    } as const;
    const ids = [
      'f73642fc-7636-46ce-b1bb-d42986912f08',
      'c73642fc-7636-46ce-b1bb-d42986912f08',
      '173642fc-7636-46ce-b1bb-d42986912f08',
    ];
    const [pending] = await seedJobs(
      {},
      { ...failed, id: ids[1], created_at: baseTime },
      { ...failed, id: ids[0], created_at: baseTime },
      { ...failed, id: ids[2], created_at: older },
    );
    const before = await Promise.all([pending.id, ...ids].map(getJob));
    smtpEnabled = false;
    await processor.processPending();
    for (const mutation of [enqueueTestEmail(), retry(ids[0])]) {
      await mutation.expect(503, {
        statusCode: 503,
        message: 'Отправка почты отключена',
        error: 'Service Unavailable',
      });
    }
    for (const [page, rows] of [
      [1, ids.slice(0, 2)],
      [2, ids.slice(2)],
    ] as const) {
      const { body }: { body: unknown } = await getJobs()
        .query({ status: 'failed', page, limit: 2 })
        .expect(200);
      expect(body).toMatchObject({
        total: 3,
        page,
        limit: 2,
        items: rows.map((id) => ({ id, status: 'failed' })),
      });
    }
    await getJobs()
      .query({ status: 'cancelled', page: 1, limit: 100 })
      .expect(200, {
        items: [],
        total: 0,
        page: 1,
        limit: 100,
      });
    expect(await Promise.all([pending.id, ...ids].map(getJob))).toEqual(before);
    expect(await db.$count(email_jobs)).toBe(4);
    expect(send).not.toHaveBeenCalled();
  });

  it('позволяет другому администратору повторить исходное письмо ровно один раз', async () => {
    const other = await seedAdmin('retryactor');
    const { accessToken } = await login(app, other.identifier, password);
    const id = readAcceptedId(await enqueueTestEmail().expect(202));
    send.mockResolvedValueOnce('permanent');
    await processor.processPending();
    const failed = await getJob(id);
    expect(failed).toMatchObject({
      status: 'failed',
      attempts: 1,
      errorCode: 'permanent',
    });

    const [queued, denied] = await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ id: email_jobs.id })
          .from(email_jobs)
          .where(eq(email_jobs.id, id))
          .for('update'),
      [
        retry(id, accessToken)
          .expect('Content-Type', /json/)
          .expect(202, { id }),
        retry(id).expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message: 'Повторная отправка недоступна',
          error: 'Conflict',
        }),
      ],
    );
    expect(queued.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getJob(id)).toEqual({
      ...failed,
      status: 'pending',
      attempts: 0,
      errorCode: null,
      nextAttemptAt: expect.any(Date),
    });
    expect(await db.$count(email_jobs)).toBe(1);

    await processor.processPending();

    expect(
      send.mock.calls.map(([message]) => [message.messageId, message.to]),
    ).toEqual([
      [id, `${prefix}-admin@school.test`],
      [id, `${prefix}-admin@school.test`],
    ]);
    expect(await getJob(id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      errorCode: null,
    });
  }, 10_000);

  it('сохраняет задания при невозможном повторе и требует адрес для тестового письма', async () => {
    const noEmail = await seedAdmin('noemail', false);
    const { accessToken } = await login(app, noEmail.identifier, password);
    await enqueueTestEmail(accessToken).expect(409, {
      statusCode: 409,
      message: 'Почта администратора недоступна',
      error: 'Conflict',
    });
    expect(await db.$count(email_jobs)).toBe(0);

    const failed = {
      status: 'failed',
      attempts: 1,
      next_attempt_at: null,
      error_code: 'configuration',
    } as const;
    const past = new Date(Date.now() - 60_000);
    const [expired, unavailable] = await seedJobs(
      {
        ...failed,
        created_at: new Date(past.getTime() - 60_000),
        expires_at: past,
      },
      { ...failed, user_id: noEmail.id },
    );
    const ids = [expired.id, unavailable.id];
    const before = await Promise.all(ids.map(getJob));
    await retry(randomUUID()).expect(404, {
      statusCode: 404,
      message: 'Задание не найдено',
      error: 'Not Found',
    });
    for (const id of ids) {
      await retry(id).expect(409, {
        statusCode: 409,
        message: 'Повторная отправка недоступна',
        error: 'Conflict',
      });
    }
    expect(await Promise.all(ids.map(getJob))).toEqual(before);
    expect(send).not.toHaveBeenCalled();
  });

  it('не передаёт SMTP просроченные задания и задания для недоступных получателей', async () => {
    const changed = await seedAdmin('changed');
    const blocked = await seedAdmin('blocked');
    const lostRole = await seedAdmin('lostrole');
    const noEmail = await seedAdmin('removedemail');
    const past = new Date(Date.now() - 60_000);
    const [expired, ...unavailable] = await seedJobs(
      { created_at: new Date(past.getTime() - 60_000), expires_at: past },
      ...[changed, blocked, lostRole, noEmail].map(({ id }) => ({
        user_id: id,
      })),
    );
    const changedJob = await getJob(unavailable[0].id);
    await db
      .update(users)
      .set({
        email: `${prefix}-replaced@school.test`,
        updated_at: new Date(changedJob.createdAt.getTime() + 1_000),
      })
      .where(eq(users.id, changed.id));
    await db
      .insert(account_blocks)
      .values({ user_id: blocked.id, blocked_by: actors.admin.id });
    await db.delete(users_roles).where(eq(users_roles.user_id, lostRole.id));
    await db
      .update(users)
      .set({
        email: null,
        login: 'email.jobs.removedemail',
        updated_at: changedJob.createdAt,
      })
      .where(eq(users.id, noEmail.id));

    await processor.processPending();

    expect(send).not.toHaveBeenCalled();
    expect(await getJob(expired.id)).toMatchObject({
      status: 'cancelled',
      errorCode: 'expired',
      attempts: 0,
      nextAttemptAt: null,
    });
    for (const { id } of unavailable) {
      expect(await getJob(id)).toMatchObject({
        status: 'cancelled',
        errorCode: 'unavailable',
        nextAttemptAt: null,
        leaseId: null,
        leaseUntil: null,
        sentAt: null,
      });
    }
  });

  it('повторяет временный отказ через 30, 120 и 300 секунд и останавливается после четвёртой попытки', async () => {
    const [{ id }] = await seedJobs({});
    send.mockResolvedValue('temporary');
    for (const [index, delay] of [30, 120, 300].entries()) {
      const before = await databaseTime();
      await processor.processPending();
      const after = await databaseTime();
      const pending = await getJob(id);
      expect(pending).toMatchObject({
        status: 'pending',
        attempts: index + 1,
        errorCode: 'temporary',
        sentAt: null,
        leaseId: null,
        leaseUntil: null,
      });
      assert(pending.nextAttemptAt instanceof Date);
      expect(pending.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
        before + delay * 1000,
      );
      expect(pending.nextAttemptAt.getTime()).toBeLessThanOrEqual(
        after + delay * 1000,
      );
      await processor.processPending();
      expect(send).toHaveBeenCalledTimes(index + 1);
      await db
        .update(email_jobs)
        .set({ next_attempt_at: sql`statement_timestamp()` })
        .where(eq(email_jobs.id, id));
    }
    await processor.processPending();
    expect(send).toHaveBeenCalledTimes(4);
    expect(await getJob(id)).toMatchObject({
      status: 'failed',
      attempts: 4,
      errorCode: 'temporary',
      nextAttemptAt: null,
      sentAt: null,
      leaseId: null,
      leaseUntil: null,
    });
  });

  it('завершает задание при первой ошибке конфигурации SMTP', async () => {
    const [{ id }] = await seedJobs({});
    send.mockResolvedValueOnce('configuration');

    await processor.processPending();

    expect(send).toHaveBeenCalledOnce();
    expect(await getJob(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      errorCode: 'configuration',
      nextAttemptAt: null,
      sentAt: null,
      leaseId: null,
      leaseUntil: null,
    });
  });

  it('подбирает потерянную аренду и завершает задание после четвёртой потерянной попытки', async () => {
    const lease = {
      status: 'processing',
      next_attempt_at: null,
      lease_until: new Date((await databaseTime()) - 1_000),
    } as const;
    const expiredAttempts = [2, 4];
    const [recoverable, interrupted, ...expired] = await seedJobs(
      { ...lease, attempts: 2, lease_id: randomUUID() },
      { ...lease, attempts: 4, lease_id: randomUUID() },
      ...expiredAttempts.map((attempts) => ({
        ...lease,
        attempts,
        lease_id: randomUUID(),
        created_at: new Date(lease.lease_until.getTime() - 60_000),
        expires_at: lease.lease_until,
      })),
    );

    await secondProcessor.processPending();

    expect(send.mock.calls.map(([message]) => message.messageId)).toEqual([
      recoverable.id,
    ]);
    expect(await getJob(recoverable.id)).toMatchObject({
      status: 'sent',
      attempts: 3,
      errorCode: null,
      sentAt: expect.any(Date),
      leaseId: null,
      leaseUntil: null,
    });
    expect(await getJob(interrupted.id)).toMatchObject({
      status: 'failed',
      attempts: 4,
      errorCode: 'interrupted',
      leaseId: null,
      leaseUntil: null,
    });
    for (const [index, attempts] of expiredAttempts.entries()) {
      expect(await getJob(expired[index].id)).toMatchObject({
        status: 'cancelled',
        attempts,
        errorCode: 'expired',
        nextAttemptAt: null,
        leaseId: null,
        leaseUntil: null,
      });
    }
  });

  it('пропускает заблокированные задания при очистке и отправке', async () => {
    const now = await databaseTime();
    const [lockedExpired, expired, locked, ready] = await seedJobs(
      {
        created_at: new Date(now - 120_001),
        expires_at: new Date(now - 60_001),
      },
      {
        created_at: new Date(now - 120_000),
        expires_at: new Date(now - 60_000),
      },
      { created_at: new Date(now - 1_000) },
      {},
    );
    const waiting = pauseNextSend();
    const original = await getJob(locked.id);
    const originalExpired = await getJob(lockedExpired.id);
    let current = Promise.resolve();
    try {
      await db.transaction(async (tx) => {
        await tx
          .select({ id: email_jobs.id })
          .from(email_jobs)
          .where(inArray(email_jobs.id, [lockedExpired.id, locked.id]))
          .for('update');
        current = processor.processPending();
        // При ожидании блокировки выходим из транзакции и даём обработчику завершиться.
        const deadline = delay(5_000, 'Обработчик ждёт блокировку', {
          ref: false,
        });
        expect(await Promise.race([waiting.entered, current, deadline])).toBe(
          ready.id,
        );
        expect(await getJob(lockedExpired.id)).toEqual(originalExpired);
        expect(await getJob(expired.id)).toMatchObject({
          status: 'cancelled',
          errorCode: 'expired',
        });
        const processing = await getJob(ready.id);
        expect(processing).toMatchObject({
          status: 'processing',
          attempts: 1,
          nextAttemptAt: null,
          leaseId: expect.any(String),
          leaseUntil: expect.any(Date),
        });
        await secondProcessor.processPending();
        expect(send).toHaveBeenCalledOnce();
        expect(await getJob(locked.id)).toEqual(original);
        expect(await getJob(ready.id)).toEqual(processing);
        waiting.finish('sent');
        await current;
      });
    } finally {
      waiting.finish('sent');
      await current;
    }
    expect(await getJob(ready.id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      leaseId: null,
      leaseUntil: null,
    });
    expect(await getJob(locked.id)).toEqual(original);
    expect(await getJob(lockedExpired.id)).toEqual(originalExpired);
  }, 10_000);

  it('принимает успешный ответ SMTP после окончания срока задания, если аренда ещё действует', async () => {
    const id = readAcceptedId(await enqueueTestEmail().expect(202));
    const waiting = pauseNextSend();
    const before = await databaseTime();
    const current = processor.processPending();
    try {
      expect(await waiting.entered).toBe(id);
      const after = await databaseTime();
      await db
        .update(email_jobs)
        .set({
          created_at: new Date(before - 120_000),
          expires_at: new Date(before - 60_000),
        })
        .where(eq(email_jobs.id, id));
      const processing = await getJob(id);
      assert(processing.leaseUntil instanceof Date);
      expect(processing.leaseUntil.getTime()).toBeGreaterThanOrEqual(
        before + 120_000,
      );
      expect(processing.leaseUntil.getTime()).toBeLessThanOrEqual(
        after + 120_000,
      );
      await secondProcessor.processPending();
      expect(await getJob(id)).toEqual(processing);
      expect(send).toHaveBeenCalledOnce();
    } finally {
      waiting.finish('sent');
      await current;
    }
    expect(await getJob(id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      sentAt: expect.any(Date),
      errorCode: null,
      leaseId: null,
      leaseUntil: null,
    });
  }, 10_000);

  it('игнорирует устаревший результат отправки после новой аренды и ручного повтора', async () => {
    const [{ id }] = await seedJobs({});
    const old = pauseNextSend();
    const first = processor.processPending();
    try {
      expect(await old.entered).toBe(id);
      const priorLease = await getJob(id);
      await db
        .update(email_jobs)
        .set({ lease_until: sql`statement_timestamp() - interval '1 second'` })
        .where(eq(email_jobs.id, id));
      send.mockResolvedValueOnce('permanent');
      await secondProcessor.processPending();
      expect(await getJob(id)).toMatchObject({
        status: 'failed',
        attempts: 2,
        errorCode: 'permanent',
      });
      await retry(id).expect(202, { id });

      const fresh = pauseNextSend();
      const current = secondProcessor.processPending();
      try {
        expect(await fresh.entered).toBe(id);
        const activeLease = await getJob(id);
        expect(activeLease).toMatchObject({
          status: 'processing',
          attempts: 1,
          leaseId: expect.any(String),
        });
        expect(activeLease.leaseId).not.toBe(priorLease.leaseId);
        old.finish('temporary');
        await first;
        expect(await getJob(id)).toEqual(activeLease);
      } finally {
        fresh.finish('sent');
        await current;
      }
    } finally {
      old.finish('temporary');
      await first;
    }
    expect(send.mock.calls.map(([message]) => message.messageId)).toEqual([
      id,
      id,
      id,
    ]);
    expect(await getJob(id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      errorCode: null,
      leaseId: null,
      leaseUntil: null,
    });
  }, 10_000);

  it('за проход отменяет до ста просроченных заданий и отправляет до десяти актуальных', async () => {
    const now = await databaseTime();
    const expired = await seedJobs(
      ...Array.from({ length: 105 }, (_, index) => ({
        created_at: new Date(now - 120_000 + index),
        expires_at: new Date(now - 60_000 + index),
        next_attempt_at: new Date(now + (index === 0 ? 60_000 : -1_000)),
      })),
    );
    const jobs = await seedJobs(...Array.from({ length: 11 }, () => ({})));
    const freshIds = jobs.map(({ id }) => id);
    const getCancelled = () =>
      db
        .select({ id: email_jobs.id })
        .from(email_jobs)
        .where(
          and(
            eq(email_jobs.status, 'cancelled'),
            eq(email_jobs.error_code, 'expired'),
          ),
        )
        .orderBy(email_jobs.created_at);
    const waiting = pauseNextSend();
    const current = processor.processPending();
    try {
      const firstId = await Promise.race([waiting.entered, current]);
      expect(freshIds).toContain(firstId);
      expect(await getCancelled()).toEqual(expired.slice(0, 100));
      await processor.processPending();
      expect(send).toHaveBeenCalledOnce();
      expect(
        await db.$count(email_jobs, eq(email_jobs.status, 'pending')),
      ).toBe(15);
    } finally {
      waiting.finish('sent');
      await current;
    }
    expect(send).toHaveBeenCalledTimes(10);
    expect(
      await db.$count(
        email_jobs,
        and(eq(email_jobs.status, 'sent'), inArray(email_jobs.id, freshIds)),
      ),
    ).toBe(10);
    expect(await getCancelled()).toEqual(expired.slice(0, 100));
    expect(await db.$count(email_jobs, eq(email_jobs.status, 'pending'))).toBe(
      6,
    );
    await processor.processPending();
    expect(send).toHaveBeenCalledTimes(11);
    expect(await db.$count(email_jobs, eq(email_jobs.status, 'sent'))).toBe(11);
    expect(await getCancelled()).toEqual(expired);
  }, 10_000);

  it('закрепляет в PostgreSQL срок, число попыток и обязательные поля состояний', async () => {
    const date = new Date(await databaseTime());
    for (const [changes, constraint] of [
      [
        { created_at: date, expires_at: date },
        'email_jobs_expiry_after_creation',
      ],
      [{ attempts: 4 }, 'email_jobs_attempts_range'],
      [{ next_attempt_at: null }, 'email_jobs_pending_next_attempt'],
      [
        {
          status: 'processing',
          attempts: 1,
          next_attempt_at: null,
          lease_id: randomUUID(),
        },
        'email_jobs_processing_lease',
      ],
      [
        { status: 'sent', attempts: 1, next_attempt_at: null, sent_at: null },
        'email_jobs_sent_time',
      ],
      [
        {
          status: 'sent',
          attempts: 1,
          next_attempt_at: null,
          created_at: date,
          sent_at: date,
          error_code: 'temporary',
        },
        'email_jobs_status_error_code',
      ],
      [
        {
          status: 'failed',
          attempts: 1,
          next_attempt_at: null,
          error_code: null,
        },
        'email_jobs_status_error_code',
      ],
      [
        { status: 'cancelled', next_attempt_at: null, error_code: null },
        'email_jobs_status_error_code',
      ],
    ] as const satisfies readonly (readonly [Partial<NewEmailJob>, string])[]) {
      await expect(seedJobs(changes)).rejects.toMatchObject({
        cause: { code: '23514', constraint },
      });
    }
    expect(await db.$count(email_jobs)).toBe(0);
  });
});
