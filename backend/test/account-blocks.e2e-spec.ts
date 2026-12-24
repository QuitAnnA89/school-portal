import { hashPassword } from '@/common/security/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  account_blocks,
  type AccountBlock,
  class_students,
  classes,
  parent_students,
  refresh_tokens,
  type Role,
  sessions,
  student_withdrawals,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  login,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const path = '/account-blocks';
const prefix = 'account-blocks';
const password = 'password';
const emptyPage = { items: [], total: 0, page: 1, limit: 20 };

const blockDetails = (row: AccountBlock) => ({
  id: row.id,
  blockedBy: row.blocked_by,
  blockedAt: row.blocked_at.toISOString(),
});

describe('Блокировки входа (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${actors[role].accessToken}`;
  const blockUser = (userId: string, authorization = auth('deputy')) =>
    http().post(path).set('Authorization', authorization).send({ userId });
  const unblock = (id: string, authorization = auth('deputy')) =>
    http().post(`${path}/${id}/unblock`).set('Authorization', authorization);
  const listBlocks = (query: object, authorization = auth('deputy')) =>
    http().get(path).set('Authorization', authorization).query(query);
  const getProfile = (accessToken: string) =>
    http().get('/users/me').set('Authorization', `Bearer ${accessToken}`);
  const refresh = (cookie: string) =>
    http().post('/auth/refresh').set('Cookie', cookie);
  const getBlocks = (...ids: string[]) =>
    db
      .select()
      .from(account_blocks)
      .where(inArray(account_blocks.user_id, ids))
      .orderBy(account_blocks.id);
  const getSignIns = (userId: string) =>
    db
      .select({
        sessionId: sessions.id,
        sessionRevokedAt: sessions.revoked_at,
        refreshId: refresh_tokens.id,
        refreshRevokedAt: refresh_tokens.revoked_at,
      })
      .from(sessions)
      .innerJoin(refresh_tokens, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(sessions.user_id, userId))
      .orderBy(sessions.id, refresh_tokens.id);

  const seedUser = async (
    label: string,
    roles: Role[],
    {
      student = false,
      lastName = 'Лаушкина',
      middleName = null,
    }: {
      student?: boolean;
      lastName?: string;
      middleName?: string | null;
    } = {},
  ) => {
    const identifier = student
      ? `account.blocks.${label.replaceAll('-', '.')}`
      : `${prefix}-${label}@school.test`;
    const login = student ? identifier : null;
    const email = student ? null : identifier;
    const [row] = await db
      .insert(users)
      .values({
        name: 'Ирина',
        last_name: lastName,
        middle_name: middleName,
        login,
        email,
        password_hash: passwordHash,
      })
      .returning({ id: users.id });
    extraUserIds.push(row.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: row.id, role })));
    }
    const profile = {
      id: row.id,
      name: 'Ирина',
      lastName,
      middleName,
      login,
      email,
      roles,
    };
    return { id: row.id, profile, identifier };
  };

  const seedOpenBlock = async (userId: string) => {
    const [row] = await db
      .insert(account_blocks)
      .values({ user_id: userId, blocked_by: actors.admin.id })
      .returning();
    return row;
  };

  const seedCurrentClass = async () => {
    const yearFilter = inArray(academic_years.start_year, [2026, 2027, 2028]);
    onTestFinished(async () => {
      const years = db
        .select({ id: academic_years.id })
        .from(academic_years)
        .where(yearFilter);
      const classIds = db
        .select({ id: classes.id })
        .from(classes)
        .where(inArray(classes.academic_year_id, years));
      const periods = db
        .select({ id: class_students.id })
        .from(class_students)
        .where(inArray(class_students.class_id, classIds));
      await db
        .delete(student_withdrawals)
        .where(inArray(student_withdrawals.class_student_id, periods));
      await db
        .delete(class_students)
        .where(inArray(class_students.class_id, classIds));
      await db.delete(classes).where(inArray(classes.academic_year_id, years));
      await db.delete(academic_years).where(yearFilter);
    });
    const [year] = await db
      .insert(academic_years)
      .values({ start_year: 2026, status: 'current' })
      .returning({ id: academic_years.id });
    const [classRow] = await db
      .insert(classes)
      .values({ academic_year_id: year.id, class_number: 2 })
      .returning({ id: classes.id });
    return { yearId: year.id, classId: classRow.id };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
  });

  afterAll(async () => {
    try {
      const studentId = actors.student.id;
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, [studentId, ...extraUserIds]));
      await db
        .delete(parent_students)
        .where(
          and(
            eq(parent_students.student_id, studentId),
            eq(parent_students.parent_id, actors.parent.id),
          ),
        );
      await deleteUsersByIds(db, extraUserIds);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('после потери телефона закрывает вход ученику и даёт войти заново после снятия блокировки', async () => {
    const { classId } = await seedCurrentClass();
    const userId = actors.student.id;
    const identifier = 'account.blocks.student';
    const startDate = '2026-09-01';
    const enrollmentId = randomUUID();
    await db.insert(class_students).values({
      id: enrollmentId,
      class_id: classId,
      student_id: userId,
      start_date: startDate,
    });
    await db.insert(parent_students).values({
      parent_id: actors.parent.id,
      student_id: userId,
    });

    const name = { name: 'Максим', lastName: 'Сидоров', middleName: null };
    const student = { id: userId, ...name };
    const profile = {
      ...student,
      login: identifier,
      email: null,
      roles: ['student'],
    };
    const list = () => listBlocks({ userId }, auth('director'));

    const lostPhone = await login(app, identifier, password);
    const otherDevice = await login(app, identifier, password);
    const signIns = await getSignIns(userId);
    expect(signIns).toHaveLength(3);
    for (const signIn of signIns) {
      expect(signIn.sessionRevokedAt).toBeNull();
      expect(signIn.refreshRevokedAt).toBeNull();
    }
    await list().expect(200, emptyPage);

    const created = await http()
      .post(path)
      .set('Authorization', auth('deputy'))
      .send({ userId })
      .expect('Content-Type', /json/)
      .expect(201);
    const openBlocks = await getBlocks(userId);
    expect(openBlocks).toHaveLength(1);
    const [block] = openBlocks;
    expect(block).toMatchObject({
      user_id: userId,
      blocked_by: actors.deputy.id,
      unblocked_by: null,
      unblocked_at: null,
    });
    const details = blockDetails(block);
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual({ ...details, userId });
    expect(created.get('Set-Cookie')).toBeUndefined();
    const visible = await list().expect(200, {
      ...emptyPage,
      items: [{ ...details, user: profile }],
      total: 1,
    });
    expect(visible.get('Set-Cookie')).toBeUndefined();
    expect(await getSignIns(userId)).toEqual(
      signIns.map((signIn) => ({
        ...signIn,
        sessionRevokedAt: expect.any(Date),
        refreshRevokedAt: expect.any(Date),
      })),
    );

    const rejectedLogin = await http()
      .post('/auth/login')
      .send({ identifier, password })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
    expect(rejectedLogin.get('Set-Cookie')).toBeUndefined();
    await getProfile(lostPhone.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    await refresh(lostPhone.refreshCookie).expect(401, {
      statusCode: 401,
      message: 'Требуется повторный вход',
      error: 'Unauthorized',
    });
    await http()
      .get('/users/me/children')
      .set('Authorization', auth('parent'))
      .expect(200, [student]);
    await http()
      .get(`/classes/${classId}/students`)
      .query({ date: startDate })
      .set('Authorization', auth('deputy'))
      .expect(200, [
        {
          id: enrollmentId,
          studentId: userId,
          ...name,
          startDate,
          endDate: null,
        },
      ]);
    await http()
      .get('/users')
      .query({ search: identifier })
      .set('Authorization', auth('deputy'))
      .expect(200, { ...emptyPage, items: [profile], total: 1 });
    expect(
      await db
        .select({ deletedAt: users.deleted_at })
        .from(users)
        .where(eq(users.id, userId)),
    ).toEqual([{ deletedAt: null }]);

    const unblocked = await http()
      .post(`${path}/${block.id}/unblock`)
      .set('Authorization', auth('director'))
      .expect('Content-Type', /json/)
      .expect(200);
    const history = await getBlocks(userId);
    const [closedBlock] = history;
    assert(closedBlock?.unblocked_at);
    expect(history).toEqual([
      {
        ...block,
        unblocked_by: actors.director.id,
        unblocked_at: expect.any(Date),
      },
    ]);
    const unblockedBody: unknown = unblocked.body;
    expect(unblockedBody).toEqual({
      ...details,
      userId,
      unblockedBy: actors.director.id,
      unblockedAt: closedBlock.unblocked_at.toISOString(),
    });
    expect(unblocked.get('Set-Cookie')).toBeUndefined();
    await list().expect(200, emptyPage);

    // Эти токены ещё не предъявлялись после блокировки.
    await getProfile(otherDevice.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    const rejectedRefresh = await refresh(otherDevice.refreshCookie).expect(
      401,
      {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      },
    );
    expect(rejectedRefresh.get('Set-Cookie')).toBeUndefined();
    const { accessToken } = await login(app, identifier, password);
    await getProfile(accessToken).expect(200, profile);
  });

  it('проверяет вход и роль на всех маршрутах, сохраняя блокировку', async () => {
    const target = await seedUser('guard', ['teacher']);
    const row = await seedOpenBlock(target.id);
    const routes = [
      () => http().post(path).send({ userId: target.id }),
      () => http().get(path).query({ userId: target.id }),
      () => http().post(`${path}/${row.id}/unblock`),
    ];
    for (const route of routes) {
      await route().expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      await route().set('Authorization', auth('teacher')).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getBlocks(target.id)).toEqual([row]);
  });

  it('проверяет UUID, строгие формы записи и границы параметров списка', async () => {
    const target = await seedUser('validation', ['parent']);
    const row = await seedOpenBlock(target.id);
    await blockUser('invalid').expect(400, {
      statusCode: 400,
      message: ['userId must be a UUID'],
      error: 'Bad Request',
    });
    await http()
      .post(path)
      .set('Authorization', auth('deputy'))
      .send({ userId: target.id, extra: true })
      .expect(400, {
        statusCode: 400,
        message: ['property extra should not exist'],
        error: 'Bad Request',
      });
    await unblock('invalid').expect(400, {
      statusCode: 400,
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
    });
    await unblock(row.id).send({ reason: 'лишнее поле' }).expect(400, {
      statusCode: 400,
      message: 'Тело запроса должно быть пустым',
      error: 'Bad Request',
    });
    for (const [query, message] of [
      [{ userId: 'invalid' }, 'userId must be a UUID'],
      [{ extra: true }, 'property extra should not exist'],
      [{ page: 0 }, 'page must not be less than 1'],
      [{ limit: 101 }, 'limit must not be greater than 100'],
    ] as const) {
      await listBlocks(query).expect(400, {
        statusCode: 400,
        message: [message],
        error: 'Bad Request',
      });
    }
    await listBlocks({ userId: target.id, page: 1, limit: 100 }).expect(200, {
      items: [{ ...blockDetails(row), user: target.profile }],
      total: 1,
      page: 1,
      limit: 100,
    });
    expect(await getBlocks(target.id)).toEqual([row]);
  });

  it('применяет все роли цели к выдаче и обеим операциям, а для инициатора берёт максимальные права', async () => {
    const target = await seedUser('protected', ['parent', 'deputy']);
    const adminTarget = await seedUser('admin-target', ['teacher', 'admin']);
    const mixed = await seedUser('mixed-actor', ['deputy', 'admin']);
    const { accessToken } = await login(app, mixed.identifier, password);
    await blockUser(target.id).expect(403, {
      statusCode: 403,
      message: 'Недостаточно прав для управления доступом',
      error: 'Forbidden',
    });
    await blockUser(adminTarget.id, auth('director')).expect(403, {
      statusCode: 403,
      message: 'Недостаточно прав для управления доступом',
      error: 'Forbidden',
    });
    expect(await getBlocks(target.id, adminTarget.id)).toEqual([]);

    await blockUser(target.id, auth('director')).expect(201);
    const [row] = await getBlocks(target.id);
    await listBlocks({ userId: target.id }).expect(200, emptyPage);
    await listBlocks({ userId: target.id }, auth('director')).expect(200, {
      ...emptyPage,
      total: 1,
      items: [
        {
          ...blockDetails(row),
          user: { ...target.profile, roles: ['deputy', 'parent'] },
        },
      ],
    });
    await unblock(row.id).expect(403, {
      statusCode: 403,
      message: 'Недостаточно прав для управления доступом',
      error: 'Forbidden',
    });
    expect(await getBlocks(target.id)).toEqual([row]);
    await unblock(row.id, auth('director')).expect(200);

    await blockUser(adminTarget.id, auth('admin')).expect(201);
    const [adminBlock] = await getBlocks(adminTarget.id);
    await listBlocks({ userId: adminTarget.id }, auth('director')).expect(
      200,
      emptyPage,
    );
    await listBlocks(
      { userId: adminTarget.id },
      `Bearer ${accessToken}`,
    ).expect(200, {
      ...emptyPage,
      total: 1,
      items: [
        {
          ...blockDetails(adminBlock),
          user: { ...adminTarget.profile, roles: ['admin', 'teacher'] },
        },
      ],
    });
    await unblock(adminBlock.id, `Bearer ${accessToken}`).expect(200);
    await blockUser(mixed.id.toUpperCase(), `Bearer ${accessToken}`).expect(
      403,
      {
        statusCode: 403,
        message: 'Недостаточно прав для управления доступом',
        error: 'Forbidden',
      },
    );
    expect(await getBlocks(mixed.id)).toEqual([]);
    const [ownHistory] = await db
      .insert(account_blocks)
      .values({
        user_id: mixed.id,
        blocked_by: actors.admin.id,
        unblocked_by: actors.admin.id,
        unblocked_at: sql`now()`,
      })
      .returning();
    await unblock(ownHistory.id.toUpperCase(), `Bearer ${accessToken}`).expect(
      403,
      {
        statusCode: 403,
        message: 'Недостаточно прав для управления доступом',
        error: 'Forbidden',
      },
    );
    expect(await getBlocks(mixed.id)).toEqual([ownHistory]);
    expect(await getBlocks(adminTarget.id)).toEqual([
      { ...adminBlock, unblocked_by: mixed.id, unblocked_at: expect.any(Date) },
    ]);

    const director = await seedUser('director-target', ['teacher']);
    // Уникальную роль на время сценария получает отдельная учётная запись.
    const directorRole = (id: string) =>
      and(eq(users_roles.user_id, id), eq(users_roles.role, 'director'));
    await db
      .update(users_roles)
      .set({ user_id: director.id })
      .where(directorRole(actors.director.id));
    onTestFinished(async () => {
      await db
        .update(users_roles)
        .set({ user_id: actors.director.id })
        .where(directorRole(director.id));
    });
    await blockUser(director.id, auth('admin')).expect(201);
    const [directorBlock] = await getBlocks(director.id);
    await listBlocks({ userId: director.id }, auth('admin')).expect(200, {
      ...emptyPage,
      total: 1,
      items: [
        {
          ...blockDetails(directorBlock),
          user: { ...director.profile, roles: ['teacher', 'director'] },
        },
      ],
    });
    await unblock(directorBlock.id, auth('admin')).expect(200);
    expect(await getBlocks(director.id)).toEqual([
      {
        ...directorBlock,
        unblocked_by: actors.admin.id,
        unblocked_at: expect.any(Date),
      },
    ]);
  });

  it('учитывает будущее замещение цели и действующие по Москве полномочия инициатора', async () => {
    const target = await seedUser('dated-target', ['teacher']);
    const acting = await seedUser('dated-actor', ['teacher']);
    const { accessToken } = await login(app, acting.identifier, password);
    const targetRole = and(
      eq(users_roles.user_id, target.id),
      eq(users_roles.role, 'deputy'),
    );
    const actingRole = and(
      eq(users_roles.user_id, acting.id),
      eq(users_roles.role, 'deputy'),
    );
    const today = sql`(now() AT TIME ZONE 'Europe/Moscow')::date`;
    await db.insert(users_roles).values([
      {
        user_id: target.id,
        role: 'deputy',
        start_date: sql`${today} + 1`,
        end_date: sql`${today} + 2`,
      },
      {
        user_id: acting.id,
        role: 'deputy',
        start_date: sql`${today} + 1`,
        end_date: sql`${today} + 2`,
      },
    ]);
    await blockUser(target.id, `Bearer ${accessToken}`).expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    await blockUser(target.id).expect(403, {
      statusCode: 403,
      message: 'Недостаточно прав для управления доступом',
      error: 'Forbidden',
    });
    await blockUser(target.id, auth('director')).expect(201);
    const [row] = await getBlocks(target.id);
    await listBlocks({ userId: target.id }).expect(200, emptyPage);
    await listBlocks({ userId: target.id }, auth('director')).expect(200, {
      ...emptyPage,
      total: 1,
      items: [{ ...blockDetails(row), user: target.profile }],
    });
    await db
      .update(users_roles)
      .set({ start_date: sql`${today} - 2`, end_date: sql`${today} - 1` })
      .where(targetRole);
    await db
      .update(users_roles)
      .set({ start_date: today, end_date: today })
      .where(actingRole);
    await listBlocks({ userId: target.id }, `Bearer ${accessToken}`).expect(
      200,
      {
        ...emptyPage,
        total: 1,
        items: [{ ...blockDetails(row), user: target.profile }],
      },
    );
    await unblock(row.id, `Bearer ${accessToken}`).expect(200);
    expect(await getBlocks(target.id)).toEqual([
      { ...row, unblocked_by: acting.id, unblocked_at: expect.any(Date) },
    ]);
  });

  it('ищет открытые записи по ФИО, логину и email и стабильно делит выдачу без дублей', async () => {
    const [first, second, third] = await Promise.all([
      seedUser('search-a', ['teacher', 'parent'], { lastName: 'Зорькина' }),
      seedUser('search-b', ['student'], {
        student: true,
        lastName: 'Зорькина',
      }),
      seedUser('search-c', ['teacher'], {
        lastName: 'Алексеева',
        middleName: 'Зорькиная',
      }),
    ]);
    const tied = [first, second].sort((a, b) => a.id.localeCompare(b.id));
    const items = [];
    for (const target of [...tied, third]) {
      items.push({
        ...blockDetails(await seedOpenBlock(target.id)),
        user: target.profile,
      });
    }
    const search = 'ирина зорькина';
    await listBlocks({ search, limit: 2 }).expect(200, {
      items: items.slice(0, 2),
      total: 3,
      page: 1,
      limit: 2,
    });
    await listBlocks({ search, page: 2, limit: 2 }).expect(200, {
      items: items.slice(2),
      total: 3,
      page: 2,
      limit: 2,
    });
    await listBlocks({ search, page: 3, limit: 2 }).expect(200, {
      items: [],
      total: 3,
      page: 3,
      limit: 2,
    });
    for (const target of [first, second]) {
      const item = items.find(({ user }) => user.id === target.id);
      assert(item);
      await listBlocks({ search: target.identifier.toUpperCase() }).expect(
        200,
        { ...emptyPage, items: [item], total: 1 },
      );
    }
    await listBlocks({ search: first.identifier, userId: second.id }).expect(
      200,
      emptyPage,
    );
  });

  it('показывает цель без ролей только администратору и скрывает мягко удалённую цель', async () => {
    const roleless = await seedUser('roleless', ['teacher']);
    const deleted = await seedUser('deleted', ['teacher']);
    const rolelessBlock = await seedOpenBlock(roleless.id);
    const deletedBlock = await seedOpenBlock(deleted.id);
    await db.delete(users_roles).where(eq(users_roles.user_id, roleless.id));
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    for (const id of [roleless.id, deleted.id, randomUUID()]) {
      await blockUser(id, auth('admin')).expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
    }
    await listBlocks({ userId: deleted.id }, auth('admin')).expect(
      200,
      emptyPage,
    );
    await listBlocks({ userId: roleless.id }, auth('director')).expect(
      200,
      emptyPage,
    );
    await listBlocks({ userId: roleless.id }, auth('admin')).expect(200, {
      ...emptyPage,
      total: 1,
      items: [
        {
          ...blockDetails(rolelessBlock),
          user: { ...roleless.profile, roles: [] },
        },
      ],
    });
    for (const id of [deletedBlock.id, randomUUID()]) {
      await unblock(id, auth('admin')).expect(404, {
        statusCode: 404,
        message: 'Блокировка не найдена',
        error: 'Not Found',
      });
    }
    await unblock(rolelessBlock.id, auth('director')).expect(403, {
      statusCode: 403,
      message: 'Недостаточно прав для управления доступом',
      error: 'Forbidden',
    });
    expect(await getBlocks(roleless.id)).toEqual([rolelessBlock]);
    expect(await getBlocks(deleted.id)).toEqual([deletedBlock]);
    await unblock(rolelessBlock.id, auth('admin')).expect(200);
    expect(await getBlocks(roleless.id)).toEqual([
      {
        ...rolelessBlock,
        unblocked_by: actors.admin.id,
        unblocked_at: expect.any(Date),
      },
    ]);
  });

  it('отклоняет запрос из старой вкладки по ID первой блокировки после повторной блокировки', async () => {
    const target = await seedUser('stale-tab', ['teacher']);
    const first = await seedOpenBlock(target.id);
    await unblock(first.id).expect(200);
    const before = await login(app, target.identifier, password);
    await blockUser(target.id).expect(201);
    const history = await getBlocks(target.id);
    const second = history.find(({ id }) => id !== first.id);
    assert(second);
    expect(history).toHaveLength(2);
    expect(second.unblocked_at).toBeNull();
    await blockUser(target.id).expect(409, {
      statusCode: 409,
      message: 'Вход уже заблокирован',
      error: 'Conflict',
    });
    await unblock(first.id).expect(409, {
      statusCode: 409,
      message: 'Блокировка уже снята',
      error: 'Conflict',
    });
    await listBlocks({ userId: target.id }).expect(200, {
      ...emptyPage,
      total: 1,
      items: [{ ...blockDetails(second), user: target.profile }],
    });
    await getProfile(before.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    expect(await getBlocks(target.id)).toEqual(history);
  });

  it('разрешает снять ранее поставленную блокировку выбывшего ученика, сохраняя выбытие', async () => {
    const { classId } = await seedCurrentClass();
    const target = await seedUser('withdrawn', ['student'], { student: true });
    const [enrollment] = await db
      .insert(class_students)
      .values({
        class_id: classId,
        student_id: target.id,
        start_date: '2026-09-01',
      })
      .returning();
    await blockUser(target.id).expect(201);
    const [block] = await getBlocks(target.id);
    const input = { studentId: target.id, withdrawalDate: '2026-10-02' };
    const { body: preview }: { body: unknown } = await http()
      .post('/student-withdrawals/preview')
      .set('Authorization', auth('deputy'))
      .send(input)
      .expect(200);
    await http()
      .post('/student-withdrawals')
      .set('Authorization', auth('deputy'))
      .send({ ...input, previewToken: readPreviewToken(preview) })
      .expect(201);
    const getWithdrawal = () =>
      db
        .select()
        .from(student_withdrawals)
        .where(eq(student_withdrawals.class_student_id, enrollment.id));
    const getPeriod = () =>
      db
        .select()
        .from(class_students)
        .where(eq(class_students.id, enrollment.id));
    const withdrawal = await getWithdrawal();
    const period = await getPeriod();
    expect(withdrawal).toMatchObject([
      { withdrawal_date: input.withdrawalDate, resolved_at: null },
    ]);
    expect(period).toMatchObject([{ end_date: '2026-10-01' }]);
    await listBlocks({ userId: target.id }).expect(200, {
      ...emptyPage,
      total: 1,
      items: [{ ...blockDetails(block), user: target.profile }],
    });
    await unblock(block.id).expect(200);
    await blockUser(target.id, auth('admin')).expect(404, {
      statusCode: 404,
      message: 'Пользователь не найден',
      error: 'Not Found',
    });
    await http()
      .post('/auth/login')
      .send({ identifier: target.identifier, password })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
    expect(await getWithdrawal()).toEqual(withdrawal);
    expect(await getPeriod()).toEqual(period);
    expect(await getBlocks(target.id)).toEqual([
      {
        ...block,
        unblocked_by: actors.deputy.id,
        unblocked_at: expect.any(Date),
      },
    ]);
  });

  it('переводит заблокированного ученика вместе с классом, сохраняя ограничение входа', async () => {
    const { classId, yearId } = await seedCurrentClass();
    const blocked = await seedUser('promotion-blocked', ['student'], {
      student: true,
    });
    const classmate = await seedUser('promotion-classmate', ['student'], {
      student: true,
    });
    const ids = [blocked.id, classmate.id];
    await db.insert(class_students).values(
      ids.map((studentId) => ({
        class_id: classId,
        student_id: studentId,
        start_date: '2026-09-01',
      })),
    );
    const [draft] = await db
      .insert(academic_years)
      .values({ start_year: 2027, status: 'draft' })
      .returning({ id: academic_years.id });
    const [nextClass] = await db
      .insert(classes)
      .values({ academic_year_id: draft.id, class_number: 3 })
      .returning({ id: classes.id });
    await blockUser(blocked.id).expect(201);
    const before = await getBlocks(blocked.id);
    const input = { currentYearId: yearId };
    const preview = await http()
      .post('/academic-years/start-next/preview')
      .set('Authorization', auth('deputy'))
      .send(input)
      .expect(200);
    const body: unknown = preview.body;
    const previewToken = readPreviewToken(body);
    expect(body).toMatchObject({
      classes: [{ id: nextClass.id, classNumber: 3, studentCount: 2 }],
      transfers: expect.arrayContaining(
        ids.map((studentId) =>
          expect.objectContaining({
            studentId,
            fromClassNumber: 2,
            toClassNumber: 3,
          }),
        ),
      ),
    });
    await http()
      .post('/academic-years/start-next')
      .set('Authorization', auth('director'))
      .send({ ...input, previewToken })
      .expect(200);
    const periods = await db
      .select({
        classId: class_students.class_id,
        studentId: class_students.student_id,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
      })
      .from(class_students)
      .where(inArray(class_students.student_id, ids))
      .orderBy(class_students.start_date, class_students.student_id);
    const sortedIds = [...ids].sort();
    expect(periods).toEqual([
      ...sortedIds.map((studentId) => ({
        classId,
        studentId,
        startDate: '2026-09-01',
        endDate: '2027-08-31',
      })),
      ...sortedIds.map((studentId) => ({
        classId: nextClass.id,
        studentId,
        startDate: '2027-09-01',
        endDate: null,
      })),
    ]);
    expect(await getBlocks(blocked.id)).toEqual(before);
    await http()
      .post('/auth/login')
      .send({ identifier: blocked.identifier, password })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
  });

  it('при взаимной блокировке оставляет одного администратора и отзывает только вход проигравшего', async () => {
    const first = await seedUser('race-admin-a', ['admin']);
    const second = await seedUser('race-admin-b', ['admin']);
    const firstLogin = await login(app, first.identifier, password);
    const secondLogin = await login(app, second.identifier, password);
    const firstSignIns = await getSignIns(first.id);
    const secondSignIns = await getSignIns(second.id);
    const [created, denied] = await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(inArray(users.id, [first.id, second.id]))
          .orderBy(users.id)
          .for('update'),
      [
        blockUser(second.id, `Bearer ${firstLogin.accessToken}`)
          .expect('Content-Type', /json/)
          .expect(201),
        blockUser(first.id, `Bearer ${secondLogin.accessToken}`)
          .expect('Content-Type', /json/)
          .expect(403, {
            statusCode: 403,
            message: 'Недостаточно прав для управления доступом',
            error: 'Forbidden',
          }),
      ],
    );
    const rows = await getBlocks(first.id, second.id);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      user_id: second.id,
      blocked_by: first.id,
      unblocked_by: null,
      unblocked_at: null,
    });
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual({ ...blockDetails(row), userId: second.id });
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getSignIns(first.id)).toEqual(firstSignIns);
    expect(await getSignIns(second.id)).toEqual(
      secondSignIns.map((entry) => ({
        ...entry,
        sessionRevokedAt: expect.any(Date),
        refreshRevokedAt: expect.any(Date),
      })),
    );
    await getProfile(firstLogin.accessToken).expect(200, first.profile);
    await getProfile(secondLogin.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
  }, 10_000);

  it('после прохождения guard заново проверяет полномочия для блокировки и снятия', async () => {
    const actor = await seedUser('race-actor', ['teacher', 'deputy']);
    const target = await seedUser('race-target', ['teacher']);
    const other = await seedUser('race-unblock-target', ['teacher']);
    const { accessToken } = await login(app, actor.identifier, password);
    await login(app, target.identifier, password);
    const before = await getSignIns(target.id);
    const open = await seedOpenBlock(other.id);
    const authorization = `Bearer ${accessToken}`;
    const requests = [
      blockUser(target.id, authorization),
      unblock(open.id, authorization),
    ];
    const responses = await runInLockQueue(
      db,
      async (tx) => {
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, actor.id))
          .for('update');
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, actor.id),
              eq(users_roles.role, 'deputy'),
            ),
          );
      },
      requests.map((pending) =>
        pending.expect('Content-Type', /json/).expect(403, {
          statusCode: 403,
          message: 'Недостаточно прав для управления доступом',
          error: 'Forbidden',
        }),
      ),
    );
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getBlocks(target.id, other.id)).toEqual([open]);
    expect(await getSignIns(target.id)).toEqual(before);
    await getProfile(accessToken).expect(200, {
      ...actor.profile,
      roles: ['teacher'],
    });
  }, 10_000);

  it('откатывает блокировку и изменение сеанса при отказе PostgreSQL отозвать refresh-токен', async () => {
    const target = await seedUser('rollback', ['parent']);
    const { accessToken } = await login(app, target.identifier, password);
    const before = await getSignIns(target.id);
    expect(before).toHaveLength(1);
    await rejectTableWrites(
      db,
      refresh_tokens,
      'account_blocks_test_reject_refresh_revoke',
      and(
        eq(refresh_tokens.id, before[0].refreshId),
        sql`${refresh_tokens.revoked_at} IS NOT NULL`,
      ),
    );
    const denied = await blockUser(target.id).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getBlocks(target.id)).toEqual([]);
    expect(await getSignIns(target.id)).toEqual(before);
    await getProfile(accessToken).expect(200, target.profile);
  });

  it('закрепляет в PostgreSQL единственную открытую запись, участников и согласованность полей снятия', async () => {
    const { id } = await seedUser('sql', ['teacher']);
    const open = await seedOpenBlock(id);
    const values = {
      user_id: id,
      blocked_by: actors.deputy.id,
      blocked_at: new Date('2026-09-01T10:00:00Z'),
    };
    await expect(
      db.insert(account_blocks).values(values),
    ).rejects.toMatchObject({
      cause: { code: '23505', constraint: 'account_blocks_one_open_per_user' },
    });
    for (const [changes, constraint] of [
      [{ blocked_by: id }, 'account_blocks_no_self_block'],
      [
        { unblocked_by: id, unblocked_at: values.blocked_at },
        'account_blocks_no_self_unblock',
      ],
      [{ unblocked_by: actors.director.id }, 'account_blocks_unblock_pair'],
      [
        {
          unblocked_by: actors.director.id,
          unblocked_at: new Date('2026-09-01T09:00:00Z'),
        },
        'account_blocks_chronology',
      ],
    ] as const) {
      await expect(
        db.insert(account_blocks).values({ ...values, ...changes }),
      ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
    }
    const [closed] = await db
      .insert(account_blocks)
      .values({
        ...values,
        unblocked_by: actors.director.id,
        unblocked_at: values.blocked_at,
      })
      .returning();
    const history = await getBlocks(id);
    expect(history).toHaveLength(2);
    expect(history).toEqual(expect.arrayContaining([open, closed]));
    for (const [changes, constraint] of [
      [{ user_id: randomUUID() }, 'account_blocks_user_id_users_id_fk'],
      [{ blocked_by: randomUUID() }, 'account_blocks_blocked_by_users_id_fk'],
      [
        { unblocked_by: randomUUID() },
        'account_blocks_unblocked_by_users_id_fk',
      ],
    ] as const) {
      await expect(
        db.insert(account_blocks).values({
          ...values,
          unblocked_by: actors.director.id,
          unblocked_at: values.blocked_at,
          ...changes,
        }),
      ).rejects.toMatchObject({ cause: { code: '23503', constraint } });
    }
  });
});
