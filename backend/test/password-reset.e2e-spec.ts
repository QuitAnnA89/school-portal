import {
  generateEmailLinkToken,
  hashPassword,
  hashToken,
} from '@/common/security/index.js';
import { EmailJobsService } from '@/features/email-jobs/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  email_jobs,
  email_verification_tokens,
  password_changes,
  password_reset_tokens,
  type Role,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { SmtpService } from '@/infrastructure/smtp/index.js';
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, type MockInstance, onTestFinished, vi } from 'vitest';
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

const portalUrl = 'https://portal.school.test';
const currentPassword = 'old-school-password';
const emailLinkSecret = 'cd'.repeat(32);

function readToken(text: string) {
  const [link] = text.match(/https:\/\/[^\s]+/) ?? [];
  assert(link);
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get(
    'reset-password',
  );
  assert(token !== null);
  expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(link).toBe(`${portalUrl}/login#reset-password=${token}`);
  return token;
}

async function createAppWithoutEmailSchedule() {
  const app = await createTestApp();
  const scheduler = app.get(SchedulerRegistry);
  if (scheduler.getCronJobs().has('email-jobs')) {
    scheduler.deleteCronJob('email-jobs');
  }
  return app;
}

describe('Восстановление пароля по почте (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let processor: EmailJobsService;
  let send: MockInstance<SmtpService['send']>;
  let passwordHash: string;
  let smtpEnabled = false;
  const userIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const forgotPassword = (email: string) =>
    http().post('/auth/forgot-password').send({ email });
  const resetPassword = (token: string, newPassword: string) =>
    http().post('/auth/reset-password').send({ token, newPassword });
  const requestEmail = (accessToken: string, email: string) =>
    http()
      .post('/auth/email/request')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email });
  const getTokens = (userId: string) =>
    db
      .select({
        id: password_reset_tokens.id,
        user_id: password_reset_tokens.user_id,
        email: password_reset_tokens.email,
        token_hash: password_reset_tokens.token_hash,
        created_at: password_reset_tokens.created_at,
        expires_at: password_reset_tokens.expires_at,
        used_at: password_reset_tokens.used_at,
        revoked_at: password_reset_tokens.revoked_at,
      })
      .from(password_reset_tokens)
      .where(eq(password_reset_tokens.user_id, userId))
      .orderBy(password_reset_tokens.created_at, password_reset_tokens.id);
  const getJobs = (userId: string) =>
    db
      .select({
        id: email_jobs.id,
        resetId: email_jobs.reset_id,
        status: email_jobs.status,
        attempts: email_jobs.attempts,
        createdAt: email_jobs.created_at,
        expiresAt: email_jobs.expires_at,
        errorCode: email_jobs.error_code,
      })
      .from(email_jobs)
      .where(eq(email_jobs.user_id, userId))
      .orderBy(email_jobs.created_at, email_jobs.id);
  const issueLink = async (email: string) => {
    await forgotPassword(email).expect(202, '');
    await processor.processPending();
    const last = send.mock.lastCall;
    assert(last && last[0].to === email);
    return readToken(last[0].text);
  };
  const ageReset = async (id: string) => {
    const [row] = await db
      .update(password_reset_tokens)
      .set({ created_at: sql`statement_timestamp() - interval '60 seconds'` })
      .where(eq(password_reset_tokens.id, id))
      .returning({ createdAt: password_reset_tokens.created_at });
    return row.createdAt;
  };
  const seedUser = async (
    label: string,
    {
      roles = ['parent'],
      verified = true,
      isTemporary = false,
    }: { roles?: Role[]; verified?: boolean; isTemporary?: boolean } = {},
  ) => {
    const email = `password-reset-${label}@school.test`;
    const [user] = await db
      .insert(users)
      .values({
        email,
        email_verified_at: verified ? sql`statement_timestamp()` : null,
        password_hash: passwordHash,
        password_is_temporary: isTemporary,
        name: 'Ирина',
        last_name: 'Павлова',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: user.id, role })));
    }
    return { id: user.id, email };
  };

  beforeAll(async () => {
    vi.stubEnv('SMTP_ENABLED', 'false');
    vi.spyOn(SmtpService.prototype, 'enabled', 'get').mockImplementation(
      () => smtpEnabled,
    );
    send = vi.spyOn(SmtpService.prototype, 'send').mockResolvedValue('sent');
    app = await createAppWithoutEmailSchedule();
    db = app.get<Database>(DB);
    processor = app.get(EmailJobsService);
    passwordHash = await hashPassword(currentPassword);
  });

  beforeEach(() => {
    vi.stubEnv('PORTAL_URL', portalUrl);
    vi.stubEnv('EMAIL_LINK_SECRET', emailLinkSecret);
    smtpEnabled = true;
    send.mockReset().mockResolvedValue('sent');
  });

  afterEach(async () => {
    // Почтовый обработчик подбирает задания всех пользователей.
    await db.delete(email_jobs).where(inArray(email_jobs.user_id, userIds));
  });

  afterAll(async () => {
    try {
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, userIds));
      await db
        .delete(email_verification_tokens)
        .where(inArray(email_verification_tokens.user_id, userIds));
      await db
        .delete(password_reset_tokens)
        .where(inArray(password_reset_tokens.user_id, userIds));
      await db
        .delete(password_changes)
        .where(inArray(password_changes.user_id, userIds));
      await deleteUsersByIds(db, userIds);
    } finally {
      await app.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('восстанавливает пароль по ссылке из письма, закрывает сеансы и отзывает подтверждение почты', async () => {
    const { id, email } = await seedUser('owner', { isTemporary: true });
    const { accessToken } = await login(app, email, currentPassword);
    await login(app, email, currentPassword);
    const signIns = await getSignIns(db, id);
    expect(signIns).toHaveLength(2);

    const accepted = await forgotPassword(` ${email.toUpperCase()} `)
      .set('Host', 'forwarded.school.test')
      .expect('Cache-Control', 'no-store')
      .expect(202, '');
    expect(accepted.get('Set-Cookie')).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    const tokens = await getTokens(id);
    expect(tokens).toMatchObject([
      { user_id: id, email, used_at: null, revoked_at: null },
    ]);
    const [row] = tokens;
    expect(row.expires_at.getTime() - row.created_at.getTime()).toBe(900_000);
    const jobs = await db
      .select({
        id: email_jobs.id,
        kind: email_jobs.kind,
        resetId: email_jobs.reset_id,
        sameCreatedAt: sql<boolean>`
          ${email_jobs.created_at} = ${password_reset_tokens.created_at}
        `,
        sameExpiry: sql<boolean>`
          ${email_jobs.expires_at} = ${password_reset_tokens.expires_at}
        `,
      })
      .from(email_jobs)
      .leftJoin(
        password_reset_tokens,
        eq(password_reset_tokens.id, email_jobs.reset_id),
      )
      .where(eq(email_jobs.user_id, id));
    expect(jobs).toEqual([
      {
        id: expect.any(String),
        kind: 'reset_password',
        resetId: row.id,
        sameCreatedAt: true,
        sameExpiry: true,
      },
    ]);

    await processor.processPending();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      to: email,
      subject: 'Восстановление пароля',
      text: expect.any(String),
      messageId: jobs[0].id,
    });
    const token = readToken(send.mock.calls[0][0].text);
    expect(row.token_hash).toBe(hashToken(token));
    await requestEmail(
      accessToken,
      'password-reset-new-address@school.test',
    ).expect(202, '');

    smtpEnabled = false;
    const newPassword = ` ${'n'.repeat(62)} `;
    const reset = await resetPassword(token, newPassword)
      .expect('Cache-Control', 'no-store')
      .expect(204, '');
    expect(reset.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(id)).toEqual([
      { ...row, used_at: expect.any(Date) },
    ]);
    expect(await getPassword(db, id)).toEqual([
      { hash: expect.stringMatching(/^\$argon2/), isTemporary: false },
    ]);
    expect(await getPasswordHistory(db, id)).toEqual([
      {
        id: expect.any(String),
        user_id: id,
        changed_by: id,
        changed_at: expect.any(Date),
      },
    ]);
    expect(await getSignIns(db, id)).toEqual(revokedSignIns(signIns));
    expect(
      await db
        .select({
          usedAt: email_verification_tokens.used_at,
          revokedAt: email_verification_tokens.revoked_at,
        })
        .from(email_verification_tokens)
        .where(eq(email_verification_tokens.user_id, id)),
    ).toEqual([{ usedAt: null, revokedAt: expect.any(Date) }]);

    for (const password of [currentPassword, newPassword.trim()]) {
      await http()
        .post('/auth/login')
        .send({ identifier: email, password })
        .expect(401, {
          statusCode: 401,
          message: 'Неверный логин или пароль',
          error: 'Unauthorized',
        });
    }
    await login(app, email, newPassword);
  });

  it('одинаково принимает запросы и ставит письма в очередь только для подходящих взрослых', async () => {
    const teacher = await seedUser('teacher', { roles: ['teacher'] });
    const deputy = await seedUser('deputy', { roles: ['deputy'] });
    const director = await seedUser('director', { roles: ['director'] });
    const admin = await seedUser('admin-parent', {
      roles: ['admin', 'parent'],
    });
    const student = await seedUser('student-teacher', {
      roles: ['student', 'teacher'],
    });
    const unverified = await seedUser('unverified', { verified: false });
    const expiredDeputy = await seedUser('expired-deputy', { roles: [] });
    const deleted = await seedUser('deleted');
    const blocked = await seedUser('blocked');
    await db.insert(users_roles).values({
      user_id: expiredDeputy.id,
      role: 'deputy',
      start_date: sql`CURRENT_DATE - 2`,
      end_date: sql`CURRENT_DATE - 1`,
    });
    await db
      .update(users)
      .set({ deleted_at: sql`statement_timestamp()` })
      .where(eq(users.id, deleted.id));
    await db.insert(account_blocks).values({
      user_id: blocked.id,
      blocked_by: director.id,
    });

    const eligible = [teacher, deputy, director];
    const ineligible = [
      admin,
      student,
      unverified,
      expiredDeputy,
      deleted,
      blocked,
    ];
    for (const { email } of [
      ...eligible,
      ...ineligible,
      { email: 'password-reset-missing@school.test' },
    ]) {
      const response = await forgotPassword(email)
        .expect('Cache-Control', 'no-store')
        .expect(202, '');
      expect(response.get('Set-Cookie')).toBeUndefined();
    }

    expect(
      await db.$count(
        password_reset_tokens,
        inArray(
          password_reset_tokens.user_id,
          [...eligible, ...ineligible].map(({ id }) => id),
        ),
      ),
    ).toBe(eligible.length);
    expect(await db.$count(email_jobs)).toBe(eligible.length);
    await processor.processPending();
    expect(send.mock.calls.map(([message]) => message.to).sort()).toEqual(
      eligible.map(({ email }) => email).sort(),
    );
  });

  it('отклоняет лишние поля, неверный адрес, токен и пароль вне допустимых границ', async () => {
    const email = 'password-reset-validation@school.test';
    for (const [body, message] of [
      [{}, ['email must be an email']],
      [{ email: 123 }, ['email must be an email']],
      [{ email: 'invalid' }, ['email must be an email']],
      [{ email, userId: randomUUID() }, ['property userId should not exist']],
    ] as const) {
      await http().post('/auth/forgot-password').send(body).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    }
    const owner = await seedUser('validation');
    const token = await issueLink(owner.email);
    const before = await getPasswordState(db, owner.id);
    const tokens = await getTokens(owner.id);
    const jobs = await getJobs(owner.id);
    for (const [body, message] of [
      [
        { token },
        [
          'newPassword must be longer than or equal to 8 characters',
          'newPassword must be a string',
        ],
      ],
      [
        { token, newPassword: 'a'.repeat(7) },
        ['newPassword must be longer than or equal to 8 characters'],
      ],
      [
        { token, newPassword: 'a'.repeat(65) },
        ['newPassword must be shorter than or equal to 64 characters'],
      ],
      [
        { token: token.slice(1), newPassword: 'new-pass' },
        [
          'token must match /^[A-Za-z0-9_-]{43}$/ regular expression',
          'token must be longer than or equal to 43 characters',
        ],
      ],
      [
        { token: `${token.slice(1)}+`, newPassword: 'new-pass' },
        ['token must match /^[A-Za-z0-9_-]{43}$/ regular expression'],
      ],
      [
        { token, newPassword: 'new-pass', email },
        ['property email should not exist'],
      ],
      [[], 'Тело запроса должно быть объектом'],
    ] as const) {
      await http().post('/auth/reset-password').send(body).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    }
    expect(await getPasswordState(db, owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('сообщает об отсутствии настроек одинаково для известных и неизвестных адресов', async () => {
    const owner = await seedUser('configuration');
    const token = await issueLink(owner.email);
    const tokens = await getTokens(owner.id);
    const jobs = await getJobs(owner.id);
    const before = await getPasswordState(db, owner.id);
    const emails = [owner.email, 'password-reset-missing@school.test'];
    smtpEnabled = false;
    for (const email of emails) {
      await forgotPassword(email).expect(503, {
        statusCode: 503,
        message: 'Отправка почты отключена',
        error: 'Service Unavailable',
      });
    }
    smtpEnabled = true;
    for (const key of ['EMAIL_LINK_SECRET', 'PORTAL_URL'] as const) {
      const original = process.env[key];
      vi.stubEnv(key, undefined);
      for (const email of emails) {
        await forgotPassword(email).expect(503, {
          statusCode: 503,
          message: 'Восстановление пароля не настроено',
          error: 'Service Unavailable',
        });
      }
      if (key === 'EMAIL_LINK_SECRET') {
        await resetPassword(token, 'new-pass').expect(503, {
          statusCode: 503,
          message: 'Восстановление пароля не настроено',
          error: 'Service Unavailable',
        });
      }
      vi.stubEnv(key, original);
    }
    expect(await getPasswordState(db, owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('сохраняет одну ссылку и одно письмо при одновременных и повторной заявках', async () => {
    const owner = await seedUser('request-race');
    const accepted = (email: string) =>
      forgotPassword(email).expect('Cache-Control', 'no-store').expect(202, '');
    const responses = await runInLockQueue(db, lockUsers(owner.id), [
      accepted(` ${owner.email.toUpperCase()} `),
      accepted(owner.email),
    ]);
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    const tokens = await getTokens(owner.id);
    const jobs = await getJobs(owner.id);
    expect(tokens).toMatchObject([
      { email: owner.email, used_at: null, revoked_at: null },
    ]);
    expect(jobs).toMatchObject([
      { resetId: tokens[0].id, status: 'pending', attempts: 0 },
    ]);

    const repeated = await accepted(` ${owner.email.toUpperCase()} `);
    expect(repeated.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  }, 10_000);

  it.each(['expired', 'used', 'revoked'] as const)(
    'создаёт новую ссылку до истечения минуты, если прежняя в состоянии %s',
    async (state) => {
      const owner = await seedUser(`request-${state}`);
      const id = randomUUID();
      await db.insert(password_reset_tokens).values({
        id,
        user_id: owner.id,
        email: owner.email,
        token_hash: hashToken(id),
        created_at: sql`statement_timestamp() - interval '30 seconds'`,
        ...(state === 'expired' && {
          expires_at: sql`statement_timestamp() - interval '15 seconds'`,
        }),
        ...(state === 'used' && { used_at: sql`statement_timestamp()` }),
        ...(state === 'revoked' && { revoked_at: sql`statement_timestamp()` }),
      });

      await forgotPassword(owner.email).expect(202, '');

      const tokens = await getTokens(owner.id);
      expect(tokens).toMatchObject([
        { id },
        { email: owner.email, used_at: null, revoked_at: null },
      ]);
      expect(await getJobs(owner.id)).toMatchObject([
        { resetId: tokens[1].id, status: 'pending', attempts: 0 },
      ]);
    },
  );

  it('после шестидесяти заявок с одного адреса отвечает 202 без новой ссылки и письма', async () => {
    smtpEnabled = false;
    const limitedApp = await createAppWithoutEmailSchedule();
    onTestFinished(() => limitedApp.close());
    smtpEnabled = true;
    const allowed = await seedUser('limit-allowed');
    const limited = await seedUser('limit-denied');
    const submit = (email: string, forwardedFor: string) =>
      request(limitedApp.getHttpServer())
        .post('/auth/forgot-password')
        .set('X-Forwarded-For', forwardedFor)
        .send({ email })
        .expect('Cache-Control', 'no-store')
        .expect(202, '');
    for (let attempt = 0; attempt < 59; attempt += 1) {
      await submit('missing@school.test', '192.0.2.1');
    }
    const accepted = await submit(allowed.email, '192.0.2.1');
    const ignored = await submit(limited.email, '192.0.2.2');

    expect(accepted.get('Set-Cookie')).toBeUndefined();
    expect(ignored.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(allowed.id)).toHaveLength(1);
    expect(await getJobs(allowed.id)).toHaveLength(1);
    expect(await getTokens(limited.id)).toEqual([]);
    expect(await getJobs(limited.id)).toEqual([]);
  }, 10_000);

  it('сохраняет ссылку и срок при повторе доставки, а после новой заявки отклоняет старую ссылку и повтор', async () => {
    const owner = await seedUser('retry');
    const admin = await seedUser('retry-admin', { roles: ['admin'] });
    const { accessToken } = await login(app, admin.email, currentPassword);
    send.mockResolvedValueOnce('temporary');
    const token = await issueLink(owner.email);
    const [row] = await getTokens(owner.id);
    const [job] = await getJobs(owner.id);
    expect(job).toMatchObject({
      status: 'pending',
      attempts: 1,
      errorCode: 'temporary',
    });

    await db
      .update(email_jobs)
      .set({ next_attempt_at: sql`statement_timestamp()` })
      .where(eq(email_jobs.id, job.id));
    send.mockResolvedValueOnce('permanent');
    await processor.processPending();
    expect(await getJobs(owner.id)).toEqual([
      { ...job, status: 'failed', attempts: 2, errorCode: 'permanent' },
    ]);

    const retry = () =>
      http()
        .post(`/email-jobs/${job.id}/retry`)
        .set('Authorization', `Bearer ${accessToken}`);
    await retry().expect(202, { id: job.id });
    send.mockResolvedValueOnce('permanent');
    await processor.processPending();
    expect(send.mock.calls.map(([message]) => readToken(message.text))).toEqual(
      [token, token, token],
    );
    const [failed] = await getJobs(owner.id);
    expect(failed).toEqual({
      ...job,
      status: 'failed',
      attempts: 1,
      errorCode: 'permanent',
    });
    expect(await getTokens(owner.id)).toEqual([row]);

    const createdAt = await ageReset(row.id);
    await forgotPassword(owner.email).expect(202, '');
    const before = await getPasswordState(db, owner.id);
    await resetPassword(token, 'new-pass').expect(400, {
      statusCode: 400,
      message: 'Ссылка недействительна или устарела',
      error: 'Bad Request',
    });
    await retry().expect(409, {
      statusCode: 409,
      message: 'Повторная отправка недоступна',
      error: 'Conflict',
    });
    expect(await getPasswordState(db, owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toMatchObject([
      { ...row, created_at: createdAt, revoked_at: expect.any(Date) },
      { used_at: null, revoked_at: null },
    ]);
    expect(await getJobs(owner.id)).toMatchObject([
      failed,
      { status: 'pending', attempts: 0, errorCode: null },
    ]);
  });

  it('проверяет срок, назначение, ключ, текущую почту и роли заново при использовании ссылки', async () => {
    const expired = await seedUser('expired');
    const rotated = await seedUser('rotated');
    const reassigned = await seedUser('reassigned');
    const denied = await seedUser('denied');
    const otherPurpose = await seedUser('other-purpose');
    send.mockResolvedValue('temporary');
    const rotatedToken = await issueLink(rotated.email);
    vi.stubEnv('EMAIL_LINK_SECRET', 'ab'.repeat(32));

    const expiredToken = await issueLink(expired.email);
    const reassignedToken = await issueLink(reassigned.email);
    const deniedToken = await issueLink(denied.email);
    await forgotPassword(otherPurpose.email).expect(202, '');
    const [otherPurposeRow] = await getTokens(otherPurpose.id);
    const verificationToken = generateEmailLinkToken(
      'verify-email',
      otherPurposeRow.id,
    );
    // Хеш чужого назначения совпадает с записью, поэтому одного поиска по хешу мало.
    await db
      .update(password_reset_tokens)
      .set({ token_hash: hashToken(verificationToken) })
      .where(eq(password_reset_tokens.id, otherPurposeRow.id));
    await db
      .update(password_reset_tokens)
      .set({
        created_at: sql`statement_timestamp() - interval '16 minutes'`,
        expires_at: sql`statement_timestamp() - interval '1 minute'`,
      })
      .where(eq(password_reset_tokens.user_id, expired.id));
    const retryOwners = [expired, rotated, reassigned, denied];
    await db
      .update(email_jobs)
      .set({ next_attempt_at: sql`statement_timestamp()` })
      .where(
        inArray(
          email_jobs.user_id,
          retryOwners.map(({ id }) => id),
        ),
      );
    await db
      .update(users)
      .set({ email: 'password-reset-reassigned-new@school.test' })
      .where(eq(users.id, reassigned.id));
    await db.insert(users_roles).values({ user_id: denied.id, role: 'admin' });

    const owners = [...retryOwners, otherPurpose];
    const states = await Promise.all(
      owners.map(({ id }) => getPasswordState(db, id)),
    );
    const tokens = await Promise.all(owners.map(({ id }) => getTokens(id)));
    for (const token of [
      'a'.repeat(43),
      expiredToken,
      rotatedToken,
      reassignedToken,
      deniedToken,
      verificationToken,
    ]) {
      await resetPassword(token, 'new-pass').expect(400, {
        statusCode: 400,
        message: 'Ссылка недействительна или устарела',
        error: 'Bad Request',
      });
    }
    expect(
      await Promise.all(owners.map(({ id }) => getPasswordState(db, id))),
    ).toEqual(states);
    expect(await Promise.all(owners.map(({ id }) => getTokens(id)))).toEqual(
      tokens,
    );

    send.mockClear();
    await processor.processPending();
    expect(send).not.toHaveBeenCalled();
    expect(await getJobs(expired.id)).toMatchObject([
      { status: 'cancelled', errorCode: 'expired' },
    ]);
    for (const { id } of [rotated, reassigned, denied, otherPurpose]) {
      expect(await getJobs(id)).toMatchObject([
        { status: 'cancelled', errorCode: 'unavailable' },
      ]);
    }
  });

  it('сохраняет ссылку и состояние аккаунта при попытке оставить текущий пароль', async () => {
    const owner = await seedUser('same-password');
    await login(app, owner.email, currentPassword);
    const token = await issueLink(owner.email);
    const before = await getPasswordState(db, owner.id);
    const tokens = await getTokens(owner.id);
    await resetPassword(token, currentPassword).expect(400, {
      statusCode: 400,
      message: 'Новый пароль должен отличаться от текущего',
      error: 'Bad Request',
    });
    expect(await getPasswordState(db, owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toEqual(tokens);
    await resetPassword(token, 'new-pass').expect(204, '');
  });

  it('отзывает ссылки после смены или выдачи пароля, блокировки и подтверждения другого адреса', async () => {
    const changed = await seedUser('changed');
    const issued = await seedUser('issued');
    const blocked = await seedUser('block-after-issue');
    const confirmed = await seedUser('confirmed');
    const deputy = await seedUser('issuer', { roles: ['deputy'] });
    const issuer = await login(app, deputy.email, currentPassword);
    const ownSession = await login(app, changed.email, currentPassword);
    const emailSession = await login(app, confirmed.email, currentPassword);
    const owners = [changed, issued, blocked, confirmed];
    const tokens: string[] = [];
    for (const owner of owners) {
      tokens.push(await issueLink(owner.email));
    }
    await http()
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${ownSession.accessToken}`)
      .send({ currentPassword, newPassword: 'new-pass' })
      .expect(204, '');
    await http()
      .post('/auth/issue-temporary-password')
      .set('Authorization', `Bearer ${issuer.accessToken}`)
      .send({ userId: issued.id })
      .expect(200);
    await http()
      .post('/account-blocks')
      .set('Authorization', `Bearer ${issuer.accessToken}`)
      .send({ userId: blocked.id })
      .expect(201);
    await requestEmail(
      emailSession.accessToken,
      'password-reset-confirmed-new@school.test',
    ).expect(202, '');
    await processor.processPending();
    const verify = send.mock.lastCall?.[0].text.match(
      /#verify-email=([a-zA-Z0-9_-]{43})/,
    )?.[1];
    assert(verify);
    await http()
      .post('/auth/email/confirm')
      .send({ token: verify })
      .expect(204, '');

    const before = await Promise.all(
      owners.map(({ id }) => getPasswordState(db, id)),
    );
    for (const token of tokens) {
      await resetPassword(token, 'other-pass').expect(400, {
        statusCode: 400,
        message: 'Ссылка недействительна или устарела',
        error: 'Bad Request',
      });
    }
    expect(
      await Promise.all(owners.map(({ id }) => getPasswordState(db, id))),
    ).toEqual(before);
    for (const { id } of owners) {
      expect(await getTokens(id)).toMatchObject([
        { used_at: null, revoked_at: expect.any(Date) },
      ]);
    }
  });

  it('при двух одновременных запросах по одной ссылке меняет пароль один раз', async () => {
    const owner = await seedUser('race');
    const token = await issueLink(owner.email);
    await login(app, owner.email, currentPassword);
    const signIns = await getSignIns(db, owner.id);
    const [row] = await getTokens(owner.id);
    const [changed, denied] = await runInLockQueue(db, lockUsers(owner.id), [
      resetPassword(token, 'new-pass')
        .expect('Cache-Control', 'no-store')
        .expect(204, ''),
      resetPassword(token, 'other-pass')
        .expect('Cache-Control', 'no-store')
        .expect('Content-Type', /json/)
        .expect(400, {
          statusCode: 400,
          message: 'Ссылка недействительна или устарела',
          error: 'Bad Request',
        }),
    ]);
    expect(changed.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getTokens(owner.id)).toEqual([
      { ...row, used_at: expect.any(Date) },
    ]);
    expect(await getPasswordHistory(db, owner.id)).toMatchObject([
      { user_id: owner.id, changed_by: owner.id },
    ]);
    expect(await getSignIns(db, owner.id)).toEqual(revokedSignIns(signIns));
    await login(app, owner.email, 'new-pass');
  }, 10_000);

  it('откатывает новую заявку и отзыв прежней, если запись задания не прошла', async () => {
    const owner = await seedUser('job-rollback');
    await forgotPassword(owner.email).expect(202, '');
    const [token] = await getTokens(owner.id);
    await ageReset(token.id);
    const tokens = await getTokens(owner.id);
    const jobs = await getJobs(owner.id);
    await rejectTableWrites(
      db,
      email_jobs,
      'reset_test_reject_job',
      eq(email_jobs.user_id, owner.id),
    );
    await forgotPassword(owner.email).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(await getJobs(owner.id)).toEqual(jobs);
  });

  it('сохраняет пароль, сеансы и обе ссылки, если запись истории не прошла', async () => {
    const owner = await seedUser('history-rollback');
    const token = await issueLink(owner.email);
    const { accessToken } = await login(app, owner.email, currentPassword);
    await requestEmail(
      accessToken,
      'password-reset-history-new@school.test',
    ).expect(202, '');
    const before = await getPasswordState(db, owner.id);
    const tokens = await getTokens(owner.id);
    await rejectTableWrites(
      db,
      password_changes,
      'reset_test_reject_history',
      eq(password_changes.user_id, owner.id),
    );
    await resetPassword(token, 'new-pass').expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getPasswordState(db, owner.id)).toEqual(before);
    expect(await getTokens(owner.id)).toEqual(tokens);
    expect(
      await db
        .select({
          usedAt: email_verification_tokens.used_at,
          revokedAt: email_verification_tokens.revoked_at,
        })
        .from(email_verification_tokens)
        .where(eq(email_verification_tokens.user_id, owner.id)),
    ).toEqual([{ usedAt: null, revokedAt: null }]);
  });

  it('защищает единственную открытую ссылку и связь задания с владельцем на уровне БД', async () => {
    const owner = await seedUser('constraints');
    const other = await seedUser('constraints-other');
    await forgotPassword(owner.email).expect(202, '');
    const [row] = await getTokens(owner.id);
    const base = {
      id: randomUUID(),
      user_id: owner.id,
      email: owner.email,
      token_hash: hashToken('another-token'),
    };
    await expect(
      db.insert(password_reset_tokens).values(base),
    ).rejects.toMatchObject({
      cause: { code: '23505', constraint: 'password_reset_tokens_one_open' },
    });
    await expect(
      db
        .update(password_reset_tokens)
        .set({
          used_at: sql`statement_timestamp()`,
          revoked_at: sql`statement_timestamp()`,
        })
        .where(eq(password_reset_tokens.id, row.id)),
    ).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'password_reset_tokens_time' },
    });
    for (const [userId, resetId, cause] of [
      [
        other.id,
        row.id,
        { code: '23503', constraint: 'email_jobs_reset_owner_fk' },
      ],
      [
        owner.id,
        null,
        { code: '23514', constraint: 'email_jobs_verification_kind' },
      ],
    ] as const) {
      await expect(
        db.insert(email_jobs).values({
          kind: 'reset_password',
          user_id: userId,
          reset_id: resetId,
          next_attempt_at: sql`statement_timestamp()`,
        }),
      ).rejects.toMatchObject({ cause });
    }
    expect(await db.$count(email_jobs)).toBe(1);
    expect(await getTokens(owner.id)).toEqual([row]);
  });
});
