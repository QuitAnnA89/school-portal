import { hashPassword } from '@/common/security/index.js';
import {
  type Database,
  DB,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  account_blocks,
  admin_changes,
  refresh_tokens,
  type Role,
  sessions,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, onTestFinished } from 'vitest';
import {
  createTestApp,
  deleteUsersByIds,
  login,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
} from './utils/index.js';

const path = '/administrators';
const transfersPath = `${path}/transfers`;
const password = 'password';
const newAdminEmail = 'administrators-created@school.test';

describe('Управление администраторами (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let passwordHash: string;
  let director: Awaited<ReturnType<typeof seedAdult>>;
  let operator: Awaited<ReturnType<typeof seedAdult>>;
  let adminToken: string;
  const userIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (url: string, token: string) =>
    http().post(url).set('Authorization', `Bearer ${token}`);
  const get = (url: string, token: string) =>
    http().get(url).set('Authorization', `Bearer ${token}`);
  const refresh = (cookie: string) =>
    http().post('/auth/refresh').set('Cookie', cookie);
  const preview = (input: object, token = adminToken) =>
    post(`${path}/preview`, token).send(input);
  const confirm = (input: object, token = adminToken) =>
    post(path, token).send(input);
  const decide = (action: 'accept' | 'cancel', id: string, token: string) =>
    post(`${transfersPath}/${id}/${action}`, token);
  const tokenFor = async (input: object, token = adminToken) => {
    const { body }: { body: unknown } = await preview(input, token).expect(200);
    return readPreviewToken(body);
  };
  const signIn = (account: { email: string }) =>
    login(app, account.email, password);
  const runRace = (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    requests: Test[],
  ) =>
    runInLockQueue(
      db,
      lock,
      requests.map((req) =>
        req.expect('Content-Type', /json/).expect((res) => {
          expect(res.get('Set-Cookie')).toBeUndefined();
        }),
      ),
    );
  const lockParticipants =
    (...ids: string[]) =>
    (tx: Transaction) =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, ids))
        .orderBy(users.id)
        .for('update');
  const seedTransfer = async (senderId: string, recipientId: string) => {
    const [row] = await db
      .insert(admin_changes)
      .values({
        action: 'transfer',
        sender_id: senderId,
        recipient_id: recipientId,
      })
      .returning();
    return row;
  };
  const changeBody = (row: typeof admin_changes.$inferSelect) => ({
    id: row.id,
    action: row.action,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    createdAt: row.created_at.toISOString(),
    acceptedAt: row.accepted_at?.toISOString() ?? null,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
  });
  const getHistory = (senderId: string) =>
    db
      .select()
      .from(admin_changes)
      .where(eq(admin_changes.sender_id, senderId));
  const getRoles = (userId: string) =>
    db
      .select()
      .from(users_roles)
      .where(eq(users_roles.user_id, userId))
      .orderBy(users_roles.role);
  const getWorkingDays = (...ids: string[]) =>
    db
      .select()
      .from(teacher_working_days)
      .where(inArray(teacher_working_days.teacher_id, ids))
      .orderBy(teacher_working_days.teacher_id, teacher_working_days.weekday);
  const getSignIns = (userId: string) =>
    db
      .select({
        sessionId: sessions.id,
        sessionRevokedAt: sessions.revoked_at,
        refreshId: refresh_tokens.id,
        refreshRevokedAt: refresh_tokens.revoked_at,
      })
      .from(sessions)
      .leftJoin(refresh_tokens, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(sessions.user_id, userId))
      .orderBy(sessions.id, refresh_tokens.id);

  async function seedAdult(label: string, lastName: string, roles: Role[]) {
    const email = `administrators-${label}@school.test`;
    const name = 'Александр';
    const middleName = 'Иванович';
    const [{ id }] = await db
      .insert(users)
      .values({
        email,
        name,
        last_name: lastName,
        middle_name: middleName,
        password_hash: passwordHash,
      })
      .returning({ id: users.id });
    userIds.push(id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: id, role })));
    }
    return { id, email, name, lastName, middleName };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    passwordHash = await hashPassword(password);
    director = await seedAdult('director', 'Орлов', ['director']);
    operator = await seedAdult('operator', 'Смирнов', ['admin']);
    adminToken = (await signIn(operator)).accessToken;
  });

  afterAll(async () => {
    try {
      const created = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, newAdminEmail));
      const ids = [...userIds, ...created.map(({ id }) => id)];
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, ids));
      await db
        .delete(admin_changes)
        .where(
          or(
            inArray(admin_changes.sender_id, ids),
            inArray(admin_changes.recipient_id, ids),
          ),
        );
      await deleteUsersByIds(db, ids);
    } finally {
      await app.close();
    }
  });

  it('передаёт директору администрирование, сохраняя роль и график учителя', async () => {
    const teacher = await seedAdult('transfer-sender', 'Никитин', [
      'admin',
      'teacher',
    ]);
    onTestFinished(async () => {
      await db
        .delete(admin_changes)
        .where(eq(admin_changes.sender_id, teacher.id));
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, director.id),
            eq(users_roles.role, 'admin'),
          ),
        );
    });
    await db.insert(teacher_working_days).values([
      { teacher_id: teacher.id, weekday: 'wednesday' },
      { teacher_id: teacher.id, weekday: 'friday' },
    ]);
    const first = await login(app, teacher.email, password);
    const second = await login(app, teacher.email, password);
    const recipientSignIn = await login(app, director.email, password);
    const emptyPage = { items: [], total: 0, page: 1, limit: 20 };
    await get(transfersPath, recipientSignIn.accessToken).expect(
      200,
      emptyPage,
    );

    const readState = () =>
      Promise.all([
        getRoles(teacher.id),
        getRoles(director.id),
        getSignIns(teacher.id),
        getSignIns(director.id),
        getWorkingDays(teacher.id, director.id),
      ]);
    const before = await readState();
    const [senderRoles, recipientRoles, senderSignIns, recipientSignIns, days] =
      before;
    expect(senderSignIns).toEqual(
      [first, second].map(() => ({
        sessionId: expect.any(String),
        sessionRevokedAt: null,
        refreshId: expect.any(String),
        refreshRevokedAt: null,
      })),
    );

    const input = { action: 'transfer', userId: director.id };
    const sender = { ...teacher, roles: ['teacher'] };
    const recipient = { ...director, roles: ['admin', 'director'] };
    const preview = await post(`${path}/preview`, first.accessToken)
      .send(input)
      .expect(200);
    const previewBody: unknown = preview.body;
    const previewToken = readPreviewToken(previewBody);
    expect(previewBody).toEqual({
      action: 'transfer',
      sender,
      recipient,
      previewToken,
    });
    expect(preview.get('Set-Cookie')).toBeUndefined();
    expect(await getHistory(teacher.id)).toEqual([]);

    const created = await post(path, first.accessToken)
      .send({ ...input, previewToken })
      .expect(201);
    const createdBody: unknown = created.body;
    const history = await getHistory(teacher.id);
    expect(history).toHaveLength(1);
    const [pending] = history;
    expect(pending).toMatchObject({
      action: 'transfer',
      sender_id: teacher.id,
      recipient_id: director.id,
      accepted_at: null,
      cancelled_at: null,
    });
    const change = {
      id: pending.id,
      action: 'transfer',
      senderId: teacher.id,
      recipientId: director.id,
      createdAt: pending.created_at.toISOString(),
      acceptedAt: null,
      cancelledAt: null,
    };
    expect(createdBody).toEqual(change);
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(await readState()).toEqual(before);

    const pendingPage = {
      ...emptyPage,
      items: [
        { id: change.id, createdAt: change.createdAt, sender, recipient },
      ],
      total: 1,
    };
    for (const { accessToken } of [first, recipientSignIn]) {
      await get(transfersPath, accessToken).expect(200, pendingPage);
    }

    const accepted = await post(
      `${transfersPath}/${change.id}/accept`,
      recipientSignIn.accessToken,
    ).expect(200);
    const acceptedBody: unknown = accepted.body;
    const afterHistory = await getHistory(teacher.id);
    expect(afterHistory).toEqual([
      { ...pending, accepted_at: expect.any(Date) },
    ]);
    const [{ accepted_at }] = afterHistory;
    assert(accepted_at !== null);
    expect(acceptedBody).toEqual({
      ...change,
      acceptedAt: accepted_at.toISOString(),
    });
    expect(accepted.get('Set-Cookie')).toBeUndefined();
    const repeated = await decide(
      'accept',
      change.id,
      recipientSignIn.accessToken,
    ).expect(409, {
      statusCode: 409,
      message: 'Передача полномочий уже завершена',
      error: 'Conflict',
    });
    expect(repeated.get('Set-Cookie')).toBeUndefined();
    expect(await getHistory(teacher.id)).toEqual(afterHistory);
    expect(await readState()).toEqual([
      senderRoles.filter(({ role }) => role === 'teacher'),
      [
        {
          user_id: director.id,
          role: 'admin',
          start_date: null,
          end_date: null,
          created_at: expect.any(Date),
        },
        ...recipientRoles,
      ],
      senderSignIns.map((signIn) => ({
        ...signIn,
        sessionRevokedAt: expect.any(Date),
        refreshRevokedAt: expect.any(Date),
      })),
      recipientSignIns,
      days,
    ]);

    await get(transfersPath, recipientSignIn.accessToken).expect(
      200,
      emptyPage,
    );
    await get('/users/me', recipientSignIn.accessToken).expect(200, {
      ...recipient,
      login: null,
    });
    for (const { accessToken, refreshCookie } of [first, second]) {
      await get('/users/me', accessToken).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      const denied = await refresh(refreshCookie).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    const renewed = await refresh(recipientSignIn.refreshCookie).expect(200);
    const renewedBody: unknown = renewed.body;
    expect(renewedBody).toEqual({ accessToken: expect.any(String) });
    expect(renewed.get('Set-Cookie')?.[0]).toMatch(/^refresh_token=[^;]+;/);
    const teacherSignIn = await login(app, teacher.email, password);
    await get('/users/me', teacherSignIn.accessToken).expect(200, {
      ...sender,
      login: null,
    });
  });

  it('требует входа и защищает чужое предложение даже от администратора', async () => {
    const sender = await seedAdult('foreign-sender', 'Крылов', ['admin']);
    const recipient = await seedAdult('foreign-recipient', 'Соколов', [
      'teacher',
    ]);
    const pending = await seedTransfer(sender.id, recipient.id);
    const acceptUrl = `${transfersPath}/${pending.id}/accept`;
    const cancelUrl = `${transfersPath}/${pending.id}/cancel`;
    const input = { action: 'add', userId: recipient.id };
    for (const req of [
      http().post(`${path}/preview`).send(input),
      http().post(path).send(input),
      http().get(transfersPath),
      http().post(acceptUrl),
      http().post(cancelUrl),
    ]) {
      await req.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    const { accessToken } = await signIn(director);
    for (const req of [
      preview(input, accessToken),
      confirm(input, accessToken),
      post(cancelUrl, accessToken),
    ]) {
      await req.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    for (const req of [
      post(acceptUrl, adminToken),
      post(cancelUrl, adminToken),
      preview({ action: 'transfer', userId: operator.id.toUpperCase() }),
    ]) {
      const denied = await req.expect(403, {
        statusCode: 403,
        message: 'Недостаточно прав для управления администраторами',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getHistory(sender.id)).toEqual([pending]);
    expect((await getRoles(sender.id)).map(({ role }) => role)).toEqual([
      'admin',
    ]);
    expect((await getRoles(recipient.id)).map(({ role }) => role)).toEqual([
      'teacher',
    ]);
    await get(transfersPath, adminToken).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
  });

  it('проверяет формы получателя, пароль, UUID, пустое тело решения и строгую пагинацию', async () => {
    const newUser = { email: newAdminEmail, name: 'Ирина', lastName: 'Котова' };
    const positions = { action: 'add', userId: director.id };
    const previewToken = '0'.repeat(64);
    for (const input of [
      { action: 'replace', userId: director.id },
      { action: 'add' },
      { ...positions, newUser },
      { action: 'transfer', newUser },
      { ...positions, userId: null },
      { ...positions, userId: 'директор' },
      { action: 'add', newUser: { ...newUser, email: 'почта' } },
      { action: 'add', newUser: { ...newUser, roles: ['admin'] } },
    ]) {
      await preview(input).expect(400);
    }
    await confirm({ ...positions, previewToken: '0'.repeat(63) }).expect(400);
    await confirm({ ...positions, previewToken, password }).expect(400, {
      statusCode: 400,
      message: 'Пароль можно указать только для нового пользователя',
      error: 'Bad Request',
    });
    await confirm({ action: 'add', newUser, previewToken }).expect(400, {
      statusCode: 400,
      message: 'Укажите пароль нового пользователя',
      error: 'Bad Request',
    });
    await confirm({
      action: 'add',
      newUser,
      previewToken,
      password: '1234567',
    }).expect(400);
    await decide('accept', 'не-uuid', adminToken).expect(400);
    await decide('cancel', randomUUID(), adminToken)
      .send({ action: 'cancel' })
      .expect(400);
    for (const query of [
      'page=0',
      'page=1.5',
      'limit=0',
      'limit=101',
      'limit=1&limit=2',
      'search=abc',
    ]) {
      await get(`${transfersPath}?${query}`, adminToken).expect(400);
    }
    expect(await getHistory(operator.id)).toEqual([]);
  });

  it('добавляет администратора взрослому и затем передаёт ему роль без дублирования', async () => {
    const sender = await seedAdult('add-sender', 'Романов', ['admin']);
    const recipient = await seedAdult('add-recipient', 'Широков', ['parent']);
    const { accessToken } = await signIn(sender);
    const recipientSignIn = await signIn(recipient);
    const senderRoles = await getRoles(sender.id);
    const recipientRoles = await getRoles(recipient.id);
    const senderSignIns = await getSignIns(sender.id);
    const recipientSignIns = await getSignIns(recipient.id);
    const getSender = () =>
      db.select().from(users).where(eq(users.id, sender.id));
    const senderBefore = await getSender();
    const input = { action: 'add', userId: recipient.id };
    const { body }: { body: unknown } = await preview(
      input,
      accessToken,
    ).expect(200);
    const previewToken = readPreviewToken(body);
    expect(body).toEqual({
      action: 'add',
      sender: { ...sender, roles: ['admin'] },
      recipient: { ...recipient, roles: ['admin', 'parent'] },
      previewToken,
    });
    const added = await confirm({ ...input, previewToken }, accessToken).expect(
      201,
    );
    const addedBody: unknown = added.body;
    const [addition] = await getHistory(sender.id);
    expect(addition).toMatchObject({
      action: 'add',
      sender_id: sender.id,
      recipient_id: recipient.id,
      accepted_at: addition.created_at,
      cancelled_at: null,
    });
    expect(addedBody).toEqual(changeBody(addition));
    expect(added.get('Set-Cookie')).toBeUndefined();
    expect(await getRoles(sender.id)).toEqual(senderRoles);
    expect(await getSignIns(sender.id)).toEqual(senderSignIns);
    const granted = await getRoles(recipient.id);
    expect(granted).toEqual([
      expect.objectContaining({ user_id: recipient.id, role: 'admin' }),
      ...recipientRoles,
    ]);
    await preview(input, accessToken).expect(409, {
      statusCode: 409,
      message: 'У пользователя уже есть роль администратора',
      error: 'Conflict',
    });
    for (const req of [
      decide('accept', addition.id, recipientSignIn.accessToken),
      decide('cancel', randomUUID(), accessToken),
    ]) {
      await req.expect(404, {
        statusCode: 404,
        message: 'Передача полномочий не найдена',
        error: 'Not Found',
      });
    }

    const transfer = { ...input, action: 'transfer' };
    const token = await tokenFor(transfer, accessToken);
    await confirm({ ...transfer, previewToken: token }, accessToken).expect(
      201,
    );
    const pending = (await getHistory(sender.id)).find(
      ({ action }) => action === 'transfer',
    );
    assert(pending !== undefined);
    await decide('accept', pending.id, recipientSignIn.accessToken).expect(200);
    expect(await getRoles(recipient.id)).toEqual(granted);
    expect(await getSignIns(recipient.id)).toEqual(recipientSignIns);
    expect(await getRoles(sender.id)).toEqual([]);
    expect(await getSender()).toEqual(senderBefore);
  });

  it('создаёт нового администратора с нормализованным email и только одной ролью', async () => {
    const creator = await seedAdult('creator', 'Ершов', ['admin']);
    const { accessToken } = await signIn(creator);
    const profile = { email: newAdminEmail, name: 'Ирина', lastName: 'Котова' };
    const input = {
      action: 'add',
      newUser: { ...profile, email: ` ${newAdminEmail.toUpperCase()} ` },
    };
    const { body }: { body: unknown } = await preview(
      input,
      accessToken,
    ).expect(200);
    const previewToken = readPreviewToken(body);
    const target = { ...profile, middleName: null, roles: ['admin'] };
    expect(body).toEqual({
      action: 'add',
      sender: { ...creator, roles: ['admin'] },
      recipient: { ...target, id: null },
      previewToken,
    });
    const created = await confirm(
      { ...input, previewToken, password },
      accessToken,
    ).expect(201);
    const createdBody: unknown = created.body;
    const [row] = await getHistory(creator.id);
    userIds.push(row.recipient_id);
    expect(createdBody).toEqual(changeBody(row));
    expect(row).toMatchObject({
      action: 'add',
      accepted_at: row.created_at,
      cancelled_at: null,
    });
    const signedIn = await signIn(profile);
    await get('/users/me', signedIn.accessToken).expect(200, {
      ...target,
      id: row.recipient_id,
      login: null,
    });
    for (const req of [
      preview(input, accessToken),
      confirm({ ...input, previewToken, password }, accessToken),
    ]) {
      await req.expect(409, {
        statusCode: 409,
        message: 'Пользователь с таким email уже существует',
        error: 'Conflict',
      });
    }
    expect(await getHistory(creator.id)).toEqual([row]);
  });

  it('различает недоступного получателя, ученика и блокировку входа', async () => {
    const deleted = await seedAdult('deleted', 'Антонов', ['teacher']);
    const noRoles = await seedAdult('no-roles', 'Козлов', []);
    const studentWithEmail = await seedAdult('student-email', 'Серов', [
      'student',
    ]);
    const [student] = await db
      .insert(users)
      .values({
        login: 'administrators.student',
        name: 'Иван',
        last_name: 'Серов',
        password_hash: passwordHash,
      })
      .returning({ id: users.id });
    userIds.push(student.id);
    await db
      .insert(users_roles)
      .values({ user_id: student.id, role: 'student' });
    const blocked = await seedAdult('blocked', 'Бобров', ['teacher']);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    await db
      .insert(account_blocks)
      .values({ user_id: blocked.id, blocked_by: operator.id });
    for (const userId of [randomUUID(), deleted.id, noRoles.id]) {
      await preview({ action: 'add', userId }).expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
    }
    for (const { id } of [student, studentWithEmail]) {
      await preview({ action: 'add', userId: id }).expect(400, {
        statusCode: 400,
        message: 'Администратором может быть только взрослый',
        error: 'Bad Request',
      });
    }
    await preview({ action: 'transfer', userId: blocked.id }).expect(409, {
      statusCode: 409,
      message: 'Вход получателя заблокирован',
      error: 'Conflict',
    });
    expect(await getHistory(operator.id)).toEqual([]);
  });

  it('привязывает предпросмотр к действию и актуальным ролям', async () => {
    const target = await seedAdult('stale-role', 'Гусев', ['parent']);
    const input = { action: 'add', userId: target.id };
    const previewToken = await tokenFor(input);
    await db
      .insert(users_roles)
      .values({ user_id: target.id, role: 'teacher' });
    const roles = await getRoles(target.id);
    const currentToken = await tokenFor(input);
    for (const request of [
      { ...input, previewToken },
      { ...input, action: 'transfer', previewToken: currentToken },
    ]) {
      await confirm(request).expect(409, {
        statusCode: 409,
        message: 'Предварительный просмотр устарел',
        error: 'Conflict',
      });
    }
    expect(await getHistory(operator.id)).toEqual([]);
    expect(await getRoles(target.id)).toEqual(roles);
  });

  it('отменяет передачу заблокированному получателю и отклоняет старые предпросмотры', async () => {
    const sender = await seedAdult('cancel-sender', 'Комаров', ['admin']);
    const target = await seedAdult('cancel-target', 'Волков', ['teacher']);
    const { accessToken } = await signIn(sender);
    const input = { action: 'transfer', userId: target.id };
    const previewToken = await tokenFor(input, accessToken);
    await confirm({ ...input, previewToken }, accessToken).expect(201);
    const [pending] = await getHistory(sender.id);
    const add = { ...input, action: 'add' };
    const addToken = await tokenFor(add, accessToken);
    const senderRoles = await getRoles(sender.id);
    const targetRoles = await getRoles(target.id);
    const signIns = await getSignIns(sender.id);
    const [block] = await db
      .insert(account_blocks)
      .values({ user_id: target.id, blocked_by: sender.id })
      .returning();
    const cancelled = await decide('cancel', pending.id, accessToken).expect(
      200,
    );
    const cancelledBody: unknown = cancelled.body;
    const history = await getHistory(sender.id);
    expect(history).toEqual([{ ...pending, cancelled_at: expect.any(Date) }]);
    expect(cancelledBody).toEqual(changeBody(history[0]));
    expect(cancelled.get('Set-Cookie')).toBeUndefined();
    expect(
      await db
        .select()
        .from(account_blocks)
        .where(eq(account_blocks.id, block.id)),
    ).toEqual([block]);
    await db.delete(account_blocks).where(eq(account_blocks.id, block.id));
    for (const body of [
      { ...input, previewToken },
      { ...add, previewToken: addToken },
    ]) {
      await confirm(body, accessToken).expect(409, {
        statusCode: 409,
        message: 'Предварительный просмотр устарел',
        error: 'Conflict',
      });
    }
    expect(await getHistory(sender.id)).toEqual(history);
    expect(await getRoles(sender.id)).toEqual(senderRoles);
    expect(await getRoles(target.id)).toEqual(targetRoles);
    expect(await getSignIns(sender.id)).toEqual(signIns);
    expect(await tokenFor(input, accessToken)).not.toBe(previewToken);
  });

  it('показывает несколько входящих по страницам, учитывая дату, UUID и московские сроки ролей', async () => {
    const recipient = await seedAdult('list-recipient', 'Белов', ['parent']);
    const oldest = await seedAdult('list-old', 'Миронов', ['admin', 'parent']);
    const first = await seedAdult('list-first', 'Егоров', ['admin', 'teacher']);
    const second = await seedAdult('list-second', 'Киселев', [
      'admin',
      'teacher',
    ]);
    const day = sql`(statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date`;
    await db.insert(users_roles).values([
      { user_id: first.id, role: 'deputy', start_date: day, end_date: day },
      {
        user_id: second.id,
        role: 'deputy',
        start_date: sql`${day} - 1`,
        end_date: sql`${day} - 1`,
      },
    ]);
    const time = new Date('2026-09-10T09:00:00Z');
    const earlier = new Date('2026-09-09T09:00:00Z');
    const base = {
      action: 'transfer' as const,
      recipient_id: recipient.id,
      created_at: time,
    };
    const [old, low, high] = await db
      .insert(admin_changes)
      .values([
        { ...base, sender_id: oldest.id, created_at: earlier },
        {
          ...base,
          id: '00000000-0000-4000-8000-000000000101',
          sender_id: second.id,
        },
        {
          ...base,
          id: '00000000-0000-4000-8000-000000000102',
          sender_id: first.id,
        },
        { ...base, sender_id: first.id, accepted_at: time },
        { ...base, sender_id: second.id, cancelled_at: time },
        { ...base, sender_id: first.id, action: 'add', accepted_at: time },
      ])
      .returning();
    const item = (
      row: typeof admin_changes.$inferSelect,
      person: object,
      roles: Role[],
    ) => ({
      id: row.id,
      createdAt: row.created_at.toISOString(),
      sender: { ...person, roles },
      recipient: { ...recipient, roles: ['admin', 'parent'] },
    });
    const items = [
      item(high, first, ['teacher', 'deputy']),
      item(low, second, ['teacher']),
      item(old, oldest, ['parent']),
    ];
    const { accessToken } = await signIn(recipient);
    await get(`${transfersPath}?limit=2`, accessToken).expect(200, {
      items: items.slice(0, 2),
      total: 3,
      page: 1,
      limit: 2,
    });
    await get(`${transfersPath}?page=2&limit=2`, accessToken).expect(200, {
      items: items.slice(2),
      total: 3,
      page: 2,
      limit: 2,
    });
    await get(`${transfersPath}?page=2&limit=100`, accessToken).expect(200, {
      items: [],
      total: 3,
      page: 2,
      limit: 100,
    });
  });

  it('при двух подтверждениях записывает только одно ожидающее предложение', async () => {
    const sender = await seedAdult('race-create', 'Денисов', ['admin']);
    const target = await seedAdult('race-create-target', 'Гордеев', ['parent']);
    const { accessToken } = await signIn(sender);
    const input = { action: 'transfer', userId: target.id };
    const body = { ...input, previewToken: await tokenFor(input, accessToken) };
    const [created] = await runRace(lockParticipants(sender.id, target.id), [
      confirm(body, accessToken).expect(201),
      confirm(body, accessToken).expect(409, {
        statusCode: 409,
        message: 'Уже есть ожидающая передача полномочий',
        error: 'Conflict',
      }),
    ]);
    const history = await getHistory(sender.id);
    expect(history).toEqual([
      expect.objectContaining({
        action: 'transfer',
        recipient_id: target.id,
        accepted_at: null,
        cancelled_at: null,
      }),
    ]);
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual(changeBody(history[0]));
    expect((await getRoles(target.id)).map(({ role }) => role)).toEqual([
      'parent',
    ]);
  }, 10_000);

  it('при одновременных отмене и принятии сохраняет первое решение и прежние права', async () => {
    const sender = await seedAdult('race-cancel', 'Соболев', ['admin']);
    const target = await seedAdult('race-cancel-target', 'Рыбаков', ['parent']);
    const pending = await seedTransfer(sender.id, target.id);
    const author = await signIn(sender);
    const recipient = await signIn(target);
    const senderRoles = await getRoles(sender.id);
    const targetRoles = await getRoles(target.id);
    const signIns = await getSignIns(sender.id);
    const [cancelled] = await runRace(lockParticipants(sender.id, target.id), [
      decide('cancel', pending.id, author.accessToken).expect(200),
      decide('accept', pending.id, recipient.accessToken).expect(409, {
        statusCode: 409,
        message: 'Передача полномочий уже завершена',
        error: 'Conflict',
      }),
    ]);
    const history = await getHistory(sender.id);
    expect(history).toEqual([{ ...pending, cancelled_at: expect.any(Date) }]);
    const cancelledBody: unknown = cancelled.body;
    expect(cancelledBody).toEqual(changeBody(history[0]));
    expect(await getRoles(sender.id)).toEqual(senderRoles);
    expect(await getRoles(target.id)).toEqual(targetRoles);
    expect(await getSignIns(sender.id)).toEqual(signIns);
  }, 10_000);

  it.each(['блокировка', 'передача'] as const)(
    'при гонке сохраняет единственного действующего администратора, когда первой проходит %s',
    async (first) => {
      const getAdminIds = async () =>
        (
          await db
            .select({ id: users_roles.user_id })
            .from(users_roles)
            .where(eq(users_roles.role, 'admin'))
        ).map(({ id }) => id);
      const reserved = await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.role, 'admin'),
            inArray(users_roles.user_id, userIds),
          ),
        )
        .returning();
      onTestFinished(async () => {
        await db.insert(users_roles).values(reserved);
      });
      const blockFirst = first === 'блокировка';
      const label = blockFirst ? 'block-first' : 'accept-first';
      const sender = await seedAdult(`${label}-sender`, 'Фролов', ['admin']);
      const target = await seedAdult(`${label}-target`, 'Дроздов', ['teacher']);
      expect(await getAdminIds()).toEqual([sender.id]);
      const pending = await seedTransfer(sender.id, target.id);
      const author = await signIn(sender);
      const recipient = await signIn(target);
      const block = post('/account-blocks', author.accessToken).send({
        userId: target.id,
      });
      const accept = decide('accept', pending.id, recipient.accessToken);
      const requests = blockFirst
        ? [
            block.expect(201),
            accept.expect(403, {
              statusCode: 403,
              message: 'Недостаточно прав для управления администраторами',
              error: 'Forbidden',
            }),
          ]
        : [
            accept.expect(200),
            block.expect(403, {
              statusCode: 403,
              message: 'Недостаточно прав для управления доступом',
              error: 'Forbidden',
            }),
          ];
      const [success] = await runRace(
        lockParticipants(sender.id, target.id),
        requests,
      );
      const history = await getHistory(sender.id);
      const blocks = await db
        .select()
        .from(account_blocks)
        .where(inArray(account_blocks.user_id, [sender.id, target.id]));
      const responseBody: unknown = success.body;
      if (blockFirst) {
        expect(history).toEqual([pending]);
        expect(blocks).toEqual([
          expect.objectContaining({
            user_id: target.id,
            blocked_by: sender.id,
            unblocked_at: null,
          }),
        ]);
        expect(responseBody).toEqual({
          id: blocks[0].id,
          userId: target.id,
          blockedBy: sender.id,
          blockedAt: blocks[0].blocked_at.toISOString(),
        });
      } else {
        expect(history).toEqual([
          { ...pending, accepted_at: expect.any(Date) },
        ]);
        expect(blocks).toEqual([]);
        expect(responseBody).toEqual(changeBody(history[0]));
      }
      const active = blockFirst ? sender : target;
      expect(await getAdminIds()).toEqual([active.id]);
      const fresh = await signIn(active);
      await get('/users/me', fresh.accessToken).expect(200, {
        ...active,
        login: null,
        roles: blockFirst ? ['admin'] : ['admin', 'teacher'],
      });
    },
    10_000,
  );

  it('перепроверяет роль отправителя после guard при записи и обоих решениях', async () => {
    const sender = await seedAdult('race-role', 'Фомин', ['admin', 'teacher']);
    const target = await seedAdult('race-role-target', 'Борисов', ['parent']);
    const author = await signIn(sender);
    const recipient = await signIn(target);
    const input = { action: 'add', userId: target.id };
    const previewToken = await tokenFor(input, author.accessToken);
    const pending = await seedTransfer(sender.id, target.id);
    const roles = await getRoles(target.id);
    const requests = [
      confirm({ ...input, previewToken }, author.accessToken),
      decide('cancel', pending.id, author.accessToken),
    ].map((req) =>
      req.expect(403, {
        statusCode: 403,
        message: 'Недостаточно прав для управления администраторами',
        error: 'Forbidden',
      }),
    );
    await runRace(
      async (tx) => {
        await lockParticipants(sender.id, target.id)(tx);
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, sender.id),
              eq(users_roles.role, 'admin'),
            ),
          );
      },
      [
        ...requests,
        decide('accept', pending.id, recipient.accessToken).expect(409, {
          statusCode: 409,
          message: 'Отправитель больше не может передать полномочия',
          error: 'Conflict',
        }),
      ],
    );
    expect(await getHistory(sender.id)).toEqual([pending]);
    expect(await getRoles(target.id)).toEqual(roles);
    await get('/users/me', author.accessToken).expect(200, {
      ...sender,
      login: null,
      roles: ['teacher'],
    });
  }, 10_000);

  it('откатывает обе роли и отзыв входа, если PostgreSQL отклоняет запись о принятии', async () => {
    const sender = await seedAdult('rollback-sender', 'Карпов', ['admin']);
    const target = await seedAdult('rollback-target', 'Павлов', ['teacher']);
    const pending = await seedTransfer(sender.id, target.id);
    const author = await signIn(sender);
    const recipient = await signIn(target);
    const senderRoles = await getRoles(sender.id);
    const targetRoles = await getRoles(target.id);
    const signIns = await getSignIns(sender.id);
    await rejectTableWrites(
      db,
      admin_changes,
      'administrators_test_reject_accept',
      and(
        eq(admin_changes.id, pending.id),
        isNotNull(admin_changes.accepted_at),
      ),
    );
    const denied = await decide(
      'accept',
      pending.id,
      recipient.accessToken,
    ).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getHistory(sender.id)).toEqual([pending]);
    expect(await getRoles(sender.id)).toEqual(senderRoles);
    expect(await getRoles(target.id)).toEqual(targetRoles);
    expect(await getSignIns(sender.id)).toEqual(signIns);
    await get('/users/me', author.accessToken).expect(200, {
      ...sender,
      login: null,
      roles: ['admin'],
    });
  });

  it('база запрещает вторую открытую передачу, совпадение участников и неверные даты', async () => {
    const sender = await seedAdult('sql-sender', 'Седов', ['admin']);
    const target = await seedAdult('sql-target', 'Медведев', ['teacher']);
    const pending = await seedTransfer(sender.id, target.id);
    const values = {
      action: 'transfer' as const,
      sender_id: sender.id,
      recipient_id: target.id,
      created_at: pending.created_at,
    };
    await expect(
      db.insert(admin_changes).values({ ...values, recipient_id: operator.id }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'admin_changes_one_pending_per_sender',
      },
    });
    for (const [invalid, constraint] of [
      [{ recipient_id: sender.id }, 'admin_changes_distinct_users'],
      [
        { accepted_at: pending.created_at, cancelled_at: pending.created_at },
        'admin_changes_action_state',
      ],
      [{ action: 'add', accepted_at: null }, 'admin_changes_action_state'],
      [
        { cancelled_at: new Date(pending.created_at.getTime() - 1) },
        'admin_changes_chronology',
      ],
    ] as const) {
      await expect(
        db.insert(admin_changes).values({ ...values, ...invalid }),
      ).rejects.toMatchObject({
        cause: { code: '23514', constraint },
      });
    }
    expect(await getHistory(sender.id)).toEqual([pending]);
  });
});
