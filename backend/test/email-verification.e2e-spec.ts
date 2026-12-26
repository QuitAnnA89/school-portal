import {
  generateEmailLinkToken,
  hashPassword,
  hashToken,
} from '@/common/security/index.js';
import { EmailJobsService } from '@/features/email-jobs/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  email_jobs,
  email_verification_tokens,
  password_changes,
  type Role,
  sessions,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { SmtpService } from '@/infrastructure/smtp/index.js';
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, type MockInstance, onTestFinished, vi } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteUsersByIds,
  getSignIns,
  lockUsers,
  login,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const prefix = 'email-verification';
const portalUrl = 'https://portal.school.test';
const emailPath = '/auth/email';
const requestPath = `${emailPath}/request`;
const confirmPath = `${emailPath}/confirm`;
const password = 'school-password';

function readToken(text: string) {
  const [link] = text.match(/https:\/\/[^\s]+/) ?? [];
  assert(link);
  const url = new URL(link);
  expect(url.origin).toBe(portalUrl);
  expect(url.pathname).toBe('/profile');
  expect(url.search).toBe('');
  const token = new URLSearchParams(url.hash.slice(1)).get('verify-email');
  assert(token !== null);
  expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  return token;
}

describe('Подтверждение почты (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let processor: EmailJobsService;
  let send: MockInstance<SmtpService['send']>;
  let passwordHash: string;
  let smtpEnabled = false;
  const extraUsers: string[] = [];

  const http = () => request(app.getHttpServer());
  const emailFor = (role: Exclude<keyof TestUsers, 'student'>) =>
    `${prefix}-${role}@school.test`;
  const getEmail = (accessToken: string) =>
    http().get(emailPath).set('Authorization', `Bearer ${accessToken}`);
  const requestEmail = (accessToken: string, email: string) =>
    http()
      .post(requestPath)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email });
  const confirmEmail = (token: string) =>
    http().post(confirmPath).send({ token });
  const requestForUser = (
    userId: string,
    email: string,
    accessToken = actors.deputy.accessToken,
  ) =>
    http()
      .post(`/users/${userId}/email`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email });
  const postLogin = (identifier: string) =>
    http().post('/auth/login').send({ identifier, password });
  const seedUser = async (
    label: string,
    roles: Role[] = ['parent'],
    verified = false,
  ) => {
    const email = `${prefix}-${label}@school.test`;
    const [user] = await db
      .insert(users)
      .values({
        email,
        email_verified_at: verified ? sql`statement_timestamp()` : null,
        password_hash: passwordHash,
        name: 'Ирина',
        last_name: 'Павлова',
      })
      .returning({ id: users.id });
    extraUsers.push(user.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: user.id, role })));
    }
    return { id: user.id, email };
  };
  const allUserIds = () => [
    ...Object.values(actors).map(({ id }) => id),
    ...extraUsers,
  ];
  const getTokens = (userId: string) =>
    db
      .select({
        id: email_verification_tokens.id,
        requestedBy: email_verification_tokens.requested_by,
        email: email_verification_tokens.email,
        previousEmail: email_verification_tokens.previous_email,
        tokenHash: email_verification_tokens.token_hash,
        createdAt: email_verification_tokens.created_at,
        expiresAt: email_verification_tokens.expires_at,
        usedAt: email_verification_tokens.used_at,
        revokedAt: email_verification_tokens.revoked_at,
      })
      .from(email_verification_tokens)
      .where(eq(email_verification_tokens.user_id, userId))
      .orderBy(
        email_verification_tokens.created_at,
        email_verification_tokens.id,
      );
  const getJobs = (userId: string) =>
    db
      .select({
        id: email_jobs.id,
        verificationId: email_jobs.verification_id,
        kind: email_jobs.kind,
        status: email_jobs.status,
        attempts: email_jobs.attempts,
        expiresAt: email_jobs.expires_at,
        errorCode: email_jobs.error_code,
      })
      .from(email_jobs)
      .where(eq(email_jobs.user_id, userId))
      .orderBy(email_jobs.created_at, email_jobs.id);
  const getAddress = (userId: string) =>
    db
      .select({ email: users.email, verifiedAt: users.email_verified_at })
      .from(users)
      .where(eq(users.id, userId));
  const issueLink = async (
    userId: string,
    email: string,
    accessToken: string,
  ) => {
    await requestEmail(accessToken, email).expect(202, '');
    const row = (await getTokens(userId)).at(-1);
    assert(row);
    return generateEmailLinkToken('verify-email', row.id);
  };

  beforeAll(async () => {
    vi.stubEnv('PORTAL_URL', portalUrl);
    vi.stubEnv('EMAIL_LINK_SECRET', 'ab'.repeat(32));
    vi.stubEnv('SMTP_ENABLED', 'false');
    vi.spyOn(SmtpService.prototype, 'enabled', 'get').mockImplementation(
      () => smtpEnabled,
    );
    send = vi.spyOn(SmtpService.prototype, 'send').mockResolvedValue('sent');
    app = await createTestApp();
    const scheduler = app.get(SchedulerRegistry);
    if (scheduler.getCronJobs().has('email-jobs')) {
      scheduler.deleteCronJob('email-jobs');
    }
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
    processor = app.get(EmailJobsService);
  });

  beforeEach(() => {
    smtpEnabled = true;
    send.mockReset().mockResolvedValue('sent');
  });

  afterEach(async () => {
    const ids = allUserIds();
    // Почтовый обработчик подбирает задания всех пользователей.
    await db.delete(email_jobs).where(inArray(email_jobs.user_id, ids));
    await db
      .delete(email_verification_tokens)
      .where(inArray(email_verification_tokens.user_id, ids));
  });

  afterAll(async () => {
    try {
      const ids = allUserIds();
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, ids));
      await db
        .delete(password_changes)
        .where(inArray(password_changes.user_id, ids));
      await deleteUsersByIds(db, ids);
    } finally {
      await app.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('подтверждает свой адрес по ссылке из письма и сохраняет действующий сеанс', async () => {
    const { id, accessToken } = actors.parent;
    const email = emailFor('parent');
    onTestFinished(async () => {
      await db
        .update(users)
        .set({ password_is_temporary: false, email_verified_at: null })
        .where(eq(users.id, id));
    });
    await db
      .update(users)
      .set({ password_is_temporary: true })
      .where(eq(users.id, id));
    await getEmail(accessToken)
      .expect('Cache-Control', 'no-store')
      .expect(200, { email, verified: false, passwordIsTemporary: true });

    const accepted = await requestEmail(
      accessToken,
      ` ${email.toUpperCase()} `,
    ).expect(202, '');
    expect(accepted.get('Set-Cookie')).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    const [row] = await getTokens(id);
    assert(row);
    expect(row).toMatchObject({
      requestedBy: id,
      email,
      previousEmail: email,
      usedAt: null,
      revokedAt: null,
    });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(900_000);
    const [job] = await db
      .select({
        id: email_jobs.id,
        sameExpiry: sql<boolean>`
        ${email_jobs.expires_at} = ${email_verification_tokens.expires_at}
      `,
      })
      .from(email_jobs)
      .innerJoin(
        email_verification_tokens,
        eq(email_verification_tokens.id, email_jobs.verification_id),
      )
      .where(eq(email_jobs.user_id, id));
    assert(job);
    expect(job.sameExpiry).toBe(true);

    await processor.processPending();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      to: email,
      subject: 'Подтверждение почты',
      text: expect.any(String),
      messageId: job.id,
    });
    const token = readToken(send.mock.calls[0][0].text);
    expect(row.tokenHash).toBe(hashToken(token));
    const signIns = await getSignIns(db, id);

    const confirmed = await confirmEmail(token).expect(204, '');
    expect(confirmed.get('Set-Cookie')).toBeUndefined();
    expect(await getSignIns(db, id)).toEqual(signIns);
    expect(await getTokens(id)).toEqual([{ ...row, usedAt: expect.any(Date) }]);
    await getEmail(accessToken).expect(200, {
      email,
      verified: true,
      passwordIsTemporary: true,
    });
    await confirmEmail(token).expect(400, {
      statusCode: 400,
      message: 'Ссылка недействительна или устарела',
      error: 'Bad Request',
    });
    expect(await db.$count(email_jobs, eq(email_jobs.user_id, id))).toBe(1);
  });

  it('исправляет свой неподтверждённый адрес без уведомления на прежнюю почту', async () => {
    const owner = await seedUser('unverified');
    const email = 'email-verification-corrected@school.test';
    const { accessToken } = await login(app, owner.email, password);
    await requestEmail(accessToken, email)
      .set('Host', 'forwarded.school.test')
      .expect(202, '');
    await processor.processPending();
    expect(send.mock.calls.map(([message]) => message.to)).toEqual([email]);
    const token = readToken(send.mock.calls[0][0].text);

    await confirmEmail(token).expect(204, '');
    await getEmail(accessToken).expect(200, {
      email,
      verified: true,
      passwordIsTemporary: false,
    });
    expect(await getJobs(owner.id)).toMatchObject([
      { kind: 'verify_email', status: 'sent' },
    ]);
  });

  it('меняет логин только при подтверждении, сохраняет сеанс и уведомляет прежний адрес', async () => {
    const owner = await seedUser('change', ['teacher'], true);
    const replacement = `${prefix}-changed@school.test`;
    const { accessToken } = await login(app, owner.email, password);
    const findUsers = (search: string) =>
      http()
        .get('/users')
        .query({ search })
        .set('Authorization', `Bearer ${actors.deputy.accessToken}`);
    const signIns = await getSignIns(db, owner.id);
    const before = await getAddress(owner.id);
    const requested = await requestForUser(owner.id, replacement).expect(
      202,
      '',
    );
    expect(requested.get('Set-Cookie')).toBeUndefined();
    expect(await getAddress(owner.id)).toEqual(before);
    const [row] = await getTokens(owner.id);
    expect(row.requestedBy).toBe(actors.deputy.id);
    await postLogin(replacement).expect(401, {
      statusCode: 401,
      message: 'Неверный логин или пароль',
      error: 'Unauthorized',
    });

    await processor.processPending();
    expect(send.mock.calls[0][0].to).toBe(replacement);
    const token = readToken(send.mock.calls[0][0].text);
    const [changed, denied, reused] = await runInLockQueue(
      db,
      lockUsers(owner.id),
      [
        confirmEmail(token).expect(204, ''),
        postLogin(owner.email).expect(401, {
          statusCode: 401,
          message: 'Неверный логин или пароль',
          error: 'Unauthorized',
        }),
        confirmEmail(token).expect(400, {
          statusCode: 400,
          message: 'Ссылка недействительна или устарела',
          error: 'Bad Request',
        }),
      ],
    );
    for (const response of [changed, denied, reused]) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getSignIns(db, owner.id)).toEqual(signIns);
    const profile = {
      id: owner.id,
      email: replacement,
      name: 'Ирина',
      lastName: 'Павлова',
      middleName: null,
      login: null,
      roles: ['teacher'],
    };
    await http()
      .get('/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200, profile);
    await findUsers(replacement).expect(200, {
      items: [profile],
      total: 1,
      page: 1,
      limit: 20,
    });
    await findUsers(owner.email).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    await login(app, replacement, password);

    const jobs = await getJobs(owner.id);
    expect(
      jobs.map(({ kind, status, verificationId }) => ({
        kind,
        status,
        verificationId,
      })),
    ).toEqual([
      { kind: 'verify_email', status: 'sent', verificationId: row.id },
      { kind: 'email_changed', status: 'pending', verificationId: row.id },
    ]);
    await processor.processPending();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual({
      to: owner.email,
      subject: 'Адрес почты изменён',
      text: expect.any(String),
      messageId: jobs[1].id,
    });
    expect(send.mock.calls[1][0].text).not.toContain(token);
    expect(send.mock.calls[1][0].text).not.toMatch(/https?:\/\//);
  }, 10_000);

  it('применяет роли на всех защищённых маршрутах и проверяет DTO до записи', async () => {
    const email = 'candidate@school.test';
    const targetPath = `/users/${actors.teacher.id}/email`;
    for (const pending of [
      http().get(emailPath),
      http().post(requestPath).send({ email }),
      http().post(targetPath).send({ email }),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const pending of [
      getEmail(actors.student.accessToken),
      requestEmail(actors.student.accessToken, email),
      requestForUser(actors.teacher.id, email, actors.parent.accessToken),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    for (const path of [requestPath, targetPath]) {
      await http()
        .post(path)
        .set('Authorization', `Bearer ${actors.deputy.accessToken}`)
        .send({ email: 'not-an-email' })
        .expect(400, {
          statusCode: 400,
          message: ['email must be an email'],
          error: 'Bad Request',
        });
    }
    await confirmEmail('bad').expect(400, {
      statusCode: 400,
      message: [
        'token must match /^[A-Za-z0-9_-]{43}$/ regular expression',
        'token must be longer than or equal to 43 characters',
      ],
      error: 'Bad Request',
    });
    await http()
      .post(confirmPath)
      .send({ token: 'a'.repeat(43), email })
      .expect(400, {
        statusCode: 400,
        message: ['property email should not exist'],
        error: 'Bad Request',
      });
    await confirmEmail('a'.repeat(43)).expect(400, {
      statusCode: 400,
      message: 'Ссылка недействительна или устарела',
      error: 'Bad Request',
    });
    expect(await db.$count(email_jobs)).toBe(0);
    expect(await db.$count(email_verification_tokens)).toBe(0);
  });

  it('делит лимит одного инициатора между личной и служебной заявками на почту', async () => {
    const actor = await seedUser('limit-issuer', ['deputy']);
    const target = await seedUser('limit-target');
    const { accessToken } = await login(app, actor.email, password);
    const limits = app.get(RequestLimitsService);
    for (let attempt = 0; attempt < 9; attempt += 1) {
      limits.assertEmailRequest(actor.id);
    }

    await requestEmail(accessToken, actor.email).expect(202, '');
    const tokens = await getTokens(actor.id);
    const jobs = await getJobs(actor.id);
    expect(tokens).toHaveLength(1);
    expect(jobs).toHaveLength(1);

    const denied = await requestForUser(
      target.id,
      'limited-new@school.test',
      accessToken,
    ).expect(429, {
      statusCode: 429,
      message: 'Слишком много запросов. Повторите через минуту.',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(actor.id)).toEqual(tokens);
    expect(await getJobs(actor.id)).toEqual(jobs);
    expect(await getTokens(target.id)).toEqual([]);
    expect(await getJobs(target.id)).toEqual([]);
  });

  it('проверяет все роли получателя, доступность записи и служебную смену собственной почты', async () => {
    const deputy = await seedUser('access-deputy', ['deputy']);
    const { accessToken } = await login(app, deputy.email, password);
    const combined = await seedUser('combined', ['teacher', 'admin']);
    const future = await seedUser('future', ['teacher']);
    const deleted = await seedUser('deleted');
    const blocked = await seedUser('blocked');
    await db.insert(users_roles).values({
      user_id: future.id,
      role: 'deputy',
      start_date: sql`(statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date + 1`,
      end_date: sql`(statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date + 2`,
    });
    await db
      .update(users)
      .set({ deleted_at: sql`statement_timestamp()` })
      .where(eq(users.id, deleted.id));
    await db.insert(account_blocks).values({
      user_id: blocked.id,
      blocked_by: actors.admin.id,
    });

    const email = 'staff-candidate@school.test';
    for (const id of [deputy.id.toUpperCase(), combined.id, future.id]) {
      await requestForUser(id, email, accessToken).expect(403, {
        statusCode: 403,
        message: 'Недостаточно прав для изменения почты',
        error: 'Forbidden',
      });
    }
    for (const id of [randomUUID(), actors.student.id, deleted.id]) {
      await requestForUser(id, email, accessToken).expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
    }
    await requestForUser(blocked.id, email, accessToken).expect(409, {
      statusCode: 409,
      message: 'Вход пользователя заблокирован',
      error: 'Conflict',
    });
    expect(await db.$count(email_jobs)).toBe(0);
    expect(await db.$count(email_verification_tokens)).toBe(0);

    await requestForUser(combined.id, email, actors.admin.accessToken).expect(
      202,
      '',
    );
    expect(await getTokens(combined.id)).toMatchObject([
      { email, requestedBy: actors.admin.id },
    ]);
  });

  it('возвращает 503 без SMTP, настроенного адреса портала или отдельного ключа', async () => {
    const { accessToken } = actors.parent;
    const email = emailFor('parent');
    smtpEnabled = false;
    await requestEmail(accessToken, email).expect(503, {
      statusCode: 503,
      message: 'Отправка почты отключена',
      error: 'Service Unavailable',
    });
    smtpEnabled = true;
    const testSecret = process.env.EMAIL_LINK_SECRET;
    onTestFinished(() => {
      vi.stubEnv('PORTAL_URL', portalUrl);
      vi.stubEnv('EMAIL_LINK_SECRET', testSecret);
    });
    vi.stubEnv('PORTAL_URL', 'http://portal.school.test');
    await requestEmail(accessToken, email).expect(503, {
      statusCode: 503,
      message: 'Подтверждение почты не настроено',
      error: 'Service Unavailable',
    });
    vi.stubEnv('PORTAL_URL', portalUrl);
    vi.stubEnv('EMAIL_LINK_SECRET', undefined);
    for (const call of [
      requestEmail(accessToken, email),
      confirmEmail('a'.repeat(43)),
    ]) {
      await call.expect(503, {
        statusCode: 503,
        message: 'Подтверждение почты не настроено',
        error: 'Service Unavailable',
      });
    }
    expect(await db.$count(email_jobs)).toBe(0);
    expect(await db.$count(email_verification_tokens)).toBe(0);
  });

  it('проверяет занятость адреса повторно при подтверждении и сохраняет старый адрес', async () => {
    const owner = await seedUser('conflict', ['parent'], true);
    const retired = await seedUser('retired');
    const { accessToken } = await login(app, owner.email, password);
    await db
      .update(users)
      .set({ deleted_at: sql`statement_timestamp()` })
      .where(eq(users.id, retired.id));
    await requestEmail(accessToken, owner.email).expect(409, {
      statusCode: 409,
      message: 'Почта уже подтверждена',
      error: 'Conflict',
    });
    await requestEmail(accessToken, retired.email).expect(409, {
      statusCode: 409,
      message: 'Пользователь с таким email уже существует',
      error: 'Conflict',
    });
    expect(await getTokens(owner.id)).toEqual([]);
    const email = `${prefix}-occupied@school.test`;
    const token = await issueLink(owner.id, email, accessToken);
    const before = await getAddress(owner.id);
    const jobs = await getJobs(owner.id);
    await seedUser('occupied');
    await confirmEmail(token).expect(409, {
      statusCode: 409,
      message: 'Пользователь с таким email уже существует',
      error: 'Conflict',
    });
    expect(await getAddress(owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toMatchObject([{ usedAt: null }]);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('сохраняет ссылку и срок при повторах, а список очереди скрывает данные письма', async () => {
    const owner = await seedUser('retry');
    const { accessToken } = await login(app, owner.email, password);
    const token = await issueLink(owner.id, owner.email, accessToken);
    const [before] = await getJobs(owner.id);
    const admin = `Bearer ${actors.admin.accessToken}`;
    const retry = () =>
      http().post(`/email-jobs/${before.id}/retry`).set('Authorization', admin);

    send.mockResolvedValueOnce('temporary').mockResolvedValueOnce('permanent');
    await processor.processPending();
    await db
      .update(email_jobs)
      .set({ next_attempt_at: sql`statement_timestamp()` })
      .where(eq(email_jobs.id, before.id));
    await processor.processPending();
    expect(await getJobs(owner.id)).toEqual([
      { ...before, attempts: 2, status: 'failed', errorCode: 'permanent' },
    ]);

    const list = await http()
      .get('/email-jobs')
      .set('Authorization', admin)
      .expect(200);
    const body: unknown = list.body;
    expect(body).toEqual({
      items: [
        {
          id: before.id,
          kind: 'verify_email',
          status: 'failed',
          attempts: 2,
          createdAt: expect.any(String),
          nextAttemptAt: null,
          expiresAt: before.expiresAt.toISOString(),
          sentAt: null,
          errorCode: 'permanent',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    const serialized = JSON.stringify(body);
    for (const secret of [
      owner.email,
      token,
      hashToken(token),
      portalUrl,
      'ab'.repeat(32),
    ]) {
      expect(serialized).not.toContain(secret);
    }

    await retry().expect(202, { id: before.id });
    send.mockResolvedValueOnce('permanent');
    await processor.processPending();
    expect(send.mock.calls.map(([message]) => readToken(message.text))).toEqual(
      [token, token, token],
    );
    expect(await getJobs(owner.id)).toEqual([
      { ...before, attempts: 1, status: 'failed', errorCode: 'permanent' },
    ]);

    await requestEmail(accessToken, owner.email).expect(202, '');
    await retry().expect(409, {
      statusCode: 409,
      message: 'Повторная отправка недоступна',
      error: 'Conflict',
    });
    await confirmEmail(token).expect(400, {
      statusCode: 400,
      message: 'Ссылка недействительна или устарела',
      error: 'Bad Request',
    });
    expect(await getTokens(owner.id)).toMatchObject([
      { revokedAt: expect.any(Date), usedAt: null },
      { revokedAt: null, usedAt: null },
    ]);
  });

  it('просроченная ссылка, смена ключа и отзыв роли инициатора предотвращают доставку и подтверждение', async () => {
    const expired = await seedUser('expired');
    const rotated = await seedUser('rotated');
    const denied = await seedUser('denied');
    const issuer = await seedUser('issuer', ['deputy', 'teacher']);
    const { accessToken } = await login(app, issuer.email, password);
    const secret = process.env.EMAIL_LINK_SECRET;
    onTestFinished(() => {
      vi.stubEnv('EMAIL_LINK_SECRET', secret);
    });
    await requestForUser(rotated.id, rotated.email).expect(202, '');
    const [rotatedRow] = await getTokens(rotated.id);
    const rotatedToken = generateEmailLinkToken('verify-email', rotatedRow.id);
    vi.stubEnv('EMAIL_LINK_SECRET', 'cd'.repeat(32));
    await requestForUser(expired.id, expired.email).expect(202, '');
    await requestForUser(denied.id, denied.email, accessToken).expect(202, '');
    const [expiredRow] = await getTokens(expired.id);
    const [deniedRow] = await getTokens(denied.id);
    const expiry = {
      created_at: sql`statement_timestamp() - interval '16 minutes'`,
      expires_at: sql`statement_timestamp() - interval '1 minute'`,
    };
    await db
      .update(email_verification_tokens)
      .set(expiry)
      .where(eq(email_verification_tokens.id, expiredRow.id));
    await db
      .update(email_jobs)
      .set(expiry)
      .where(eq(email_jobs.verification_id, expiredRow.id));
    await db
      .delete(users_roles)
      .where(
        and(eq(users_roles.user_id, issuer.id), eq(users_roles.role, 'deputy')),
      );

    for (const token of [
      rotatedToken,
      generateEmailLinkToken('verify-email', expiredRow.id),
      generateEmailLinkToken('verify-email', deniedRow.id),
    ]) {
      await confirmEmail(token).expect(400, {
        statusCode: 400,
        message: 'Ссылка недействительна или устарела',
        error: 'Bad Request',
      });
    }
    await processor.processPending();
    expect(send).not.toHaveBeenCalled();
    for (const [userId, errorCode] of [
      [rotated.id, 'unavailable'],
      [denied.id, 'unavailable'],
      [expired.id, 'expired'],
    ]) {
      expect(await getJobs(userId)).toMatchObject([
        { status: 'cancelled', errorCode },
      ]);
      expect(await getAddress(userId)).toMatchObject([{ verifiedAt: null }]);
    }
  });

  it('отзывает ссылки при смене, сбросе пароля и блокировке владельца', async () => {
    const changed = await seedUser('changed-password');
    const reset = await seedUser('reset-password');
    const blocked = await seedUser('blocked-link');
    const { accessToken } = await login(app, changed.email, password);
    const changedToken = await issueLink(
      changed.id,
      changed.email,
      accessToken,
    );
    for (const owner of [reset, blocked]) {
      await requestForUser(owner.id, owner.email).expect(202, '');
    }

    await http()
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: password, newPassword: 'new-password' })
      .expect(204, '');
    await http()
      .post('/auth/issue-temporary-password')
      .set('Authorization', `Bearer ${actors.deputy.accessToken}`)
      .send({ userId: reset.id })
      .expect(200);
    await http()
      .post('/account-blocks')
      .set('Authorization', `Bearer ${actors.deputy.accessToken}`)
      .send({ userId: blocked.id })
      .expect(201);
    await confirmEmail(changedToken).expect(400, {
      statusCode: 400,
      message: 'Ссылка недействительна или устарела',
      error: 'Bad Request',
    });
    await processor.processPending();
    expect(send).not.toHaveBeenCalled();
    for (const { id } of [changed, reset, blocked]) {
      expect(await getTokens(id)).toMatchObject([
        { revokedAt: expect.any(Date), usedAt: null },
      ]);
      expect(await getJobs(id)).toMatchObject([
        { status: 'cancelled', errorCode: 'unavailable' },
      ]);
    }
  });

  it('проверяет запрашивающий сеанс повторно после ожидания блокировки', async () => {
    const owner = await seedUser('revoked-session');
    const { accessToken } = await login(app, owner.email, password);
    const [{ sessionId }] = await getSignIns(db, owner.id);
    const second = await login(app, owner.email, password);
    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await lockUsers(owner.id)(tx);
        await tx
          .update(sessions)
          .set({ revoked_at: sql`statement_timestamp()` })
          .where(eq(sessions.id, sessionId));
      },
      [
        requestEmail(accessToken, owner.email).expect(401, {
          statusCode: 401,
          message: 'Требуется авторизация',
          error: 'Unauthorized',
        }),
      ],
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(owner.id)).toEqual([]);
    expect(await getJobs(owner.id)).toEqual([]);
    await getEmail(second.accessToken).expect(200, {
      email: owner.email,
      verified: false,
      passwordIsTemporary: false,
    });
  }, 10_000);

  it('откатывает новую заявку и отзыв прежней при сбое постановки письма в очередь', async () => {
    const owner = await seedUser('request-rollback');
    const { accessToken } = await login(app, owner.email, password);
    await issueLink(owner.id, owner.email, accessToken);
    const tokens = await getTokens(owner.id);
    const jobs = await getJobs(owner.id);
    await rejectTableWrites(
      db,
      email_jobs,
      'verification_test_reject_request',
      eq(email_jobs.user_id, owner.id),
    );
    await requestEmail(
      accessToken,
      'request-rollback-candidate@school.test',
    ).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('откатывает подтверждение и смену адреса при сбое постановки уведомления', async () => {
    const owner = await seedUser('confirm-rollback', ['parent'], true);
    const { accessToken } = await login(app, owner.email, password);
    const token = await issueLink(
      owner.id,
      'confirm-rollback-candidate@school.test',
      accessToken,
    );
    const [before, tokens, jobs] = await Promise.all([
      getAddress(owner.id),
      getTokens(owner.id),
      getJobs(owner.id),
    ]);
    await rejectTableWrites(
      db,
      email_jobs,
      'verification_test_reject_notice',
      and(
        eq(email_jobs.user_id, owner.id),
        eq(email_jobs.kind, 'email_changed'),
      ),
    );
    await confirmEmail(token).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getAddress(owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('ограничивает открытые заявки и связывает задание с владельцем ссылки на уровне БД', async () => {
    const owner = await seedUser('constraints');
    await requestForUser(owner.id, owner.email).expect(202, '');
    const [row] = await getTokens(owner.id);
    await expect(
      db.insert(email_verification_tokens).values({
        id: randomUUID(),
        user_id: owner.id,
        requested_by: owner.id,
        email: owner.email,
        previous_email: owner.email,
        token_hash: hashToken('another-token'),
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'email_verification_tokens_one_open',
      },
    });
    for (const [userId, verificationId, cause] of [
      [
        actors.parent.id,
        row.id,
        {
          code: '23503',
          constraint: 'email_jobs_verification_owner_fk',
        },
      ],
      [
        owner.id,
        null,
        { code: '23514', constraint: 'email_jobs_verification_kind' },
      ],
    ] as const) {
      await expect(
        db.insert(email_jobs).values({
          kind: 'verify_email',
          user_id: userId,
          verification_id: verificationId,
          next_attempt_at: sql`statement_timestamp()`,
        }),
      ).rejects.toMatchObject({ cause });
    }
    expect(await db.$count(email_jobs)).toBe(1);
    expect(await getTokens(owner.id)).toEqual([row]);
  });
});
