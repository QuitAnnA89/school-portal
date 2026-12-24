import { randomUUID } from 'node:crypto';
import { hashPassword } from '@/common/security/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  deputy_appointments,
  refresh_tokens,
  type Role,
  sessions,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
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

const prefix = 'deputies';
const path = '/deputies';
const permanent = { startDate: null, endDate: null };
const emailFor = (label: string) => `${prefix}-${label}@school.test`;
const newEmail = emailFor('created');
const legacyEmail = emailFor('legacy-route');

describe('Назначение завучей (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const bearer = (accessToken: string) => `Bearer ${accessToken}`;
  const post = (
    url: string,
    input: object,
    accessToken = actors.director.accessToken,
  ) => http().post(url).set('Authorization', bearer(accessToken)).send(input);
  const preview = (input: object, accessToken?: string) =>
    post(`${path}/preview`, input, accessToken);
  const confirm = (input: object, previewToken: string, accessToken?: string) =>
    post(path, { ...input, previewToken }, accessToken);
  const tokenFor = async (input: object, accessToken?: string) => {
    const { body }: { body: unknown } = await preview(
      input,
      accessToken,
    ).expect(200);
    return readPreviewToken(body);
  };
  const list = (query: object, accessToken = actors.director.accessToken) =>
    http().get(path).set('Authorization', bearer(accessToken)).query(query);
  const archive = (accessToken: string) =>
    http()
      .get('/academic-years/archive')
      .set('Authorization', bearer(accessToken));
  const profile = (accessToken: string) =>
    http().get('/users/me').set('Authorization', bearer(accessToken));
  const getRoles = (...ids: string[]) =>
    db
      .select()
      .from(users_roles)
      .where(inArray(users_roles.user_id, ids))
      .orderBy(users_roles.user_id, users_roles.role);
  const getWorkingDays = (...ids: string[]) =>
    db
      .select()
      .from(teacher_working_days)
      .where(inArray(teacher_working_days.teacher_id, ids))
      .orderBy(teacher_working_days.teacher_id, teacher_working_days.weekday);
  const getSignIns = (id: string) =>
    db
      .select({
        sessionId: sessions.id,
        sessionRevokedAt: sessions.revoked_at,
        refreshId: refresh_tokens.id,
        refreshRevokedAt: refresh_tokens.revoked_at,
      })
      .from(sessions)
      .innerJoin(refresh_tokens, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(sessions.user_id, id))
      .orderBy(sessions.id, refresh_tokens.id);
  const getHistory = (...ids: string[]) =>
    db
      .select()
      .from(deputy_appointments)
      .where(inArray(deputy_appointments.user_id, ids))
      .orderBy(deputy_appointments.created_at, deputy_appointments.id);

  async function seedAdult(
    label: string,
    roles: Role[],
    lastName = 'Морозова',
  ) {
    const person = {
      id: randomUUID(),
      email: emailFor(label),
      name: 'Ирина',
      lastName,
      middleName: null,
      roles,
    };
    await db.insert(users).values({
      id: person.id,
      email: person.email,
      name: person.name,
      last_name: person.lastName,
      password_hash: passwordHash,
    });
    extraUserIds.push(person.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: person.id, role })));
    }
    return person;
  }

  async function schoolDates() {
    const {
      rows: [dates],
    } = await db.execute<{
      yesterday: string;
      today: string;
      tomorrow: string;
    }>(sql`
      SELECT (day - 1)::text AS yesterday, day::text AS today, (day + 1)::text AS tomorrow
      FROM (SELECT (statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date AS day) school
    `);
    return dates;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword('password');
  });

  afterAll(async () => {
    try {
      const newAccounts = await db
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.email, [newEmail, legacyEmail]));
      const extras = [...extraUserIds, ...newAccounts.map(({ id }) => id)];
      const ids = [...extras, ...Object.values(actors).map(({ id }) => id)];
      await db
        .delete(deputy_appointments)
        .where(
          or(
            inArray(deputy_appointments.actor_id, ids),
            inArray(deputy_appointments.user_id, ids),
            inArray(deputy_appointments.previous_user_id, ids),
          ),
        );
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, extras));
      await deleteUsersByIds(db, extras);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('показывает прогноз и передаёт роль от завуча с ролями учителя и родителя действующему учителю', async () => {
    const previous = {
      id: actors.deputy.id,
      email: `${prefix}-deputy@school.test`,
      name: 'Ольга',
      lastName: 'Смирнова',
      middleName: null,
      roles: ['teacher', 'parent'],
    };
    const successor = {
      id: actors.teacher.id,
      email: `${prefix}-teacher@school.test`,
      name: 'Анна',
      lastName: 'Иванова',
      middleName: 'Сергеевна',
      roles: ['teacher', 'deputy'],
    };
    await db.insert(users_roles).values([
      { user_id: previous.id, role: 'teacher' },
      { user_id: previous.id, role: 'parent' },
    ]);
    await db.insert(teacher_working_days).values({
      teacher_id: previous.id,
      weekday: 'wednesday',
    });
    const secondSignIn = await login(app, previous.email, 'password');

    const participantIds = [previous.id, successor.id];
    const [rolesBefore, daysBefore, signInsBefore] = await Promise.all([
      getRoles(...participantIds),
      getWorkingDays(...participantIds),
      getSignIns(previous.id),
    ]);
    expect(signInsBefore).toHaveLength(2);
    await archive(actors.teacher.accessToken).expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });

    const input = { previousUserId: previous.id, userId: successor.id };
    const result = { previous, successor, ...permanent };
    const forecast = await preview(input).expect(200);
    const previewBody: unknown = forecast.body;
    const previewToken = readPreviewToken(previewBody);
    expect(previewBody).toEqual({ ...result, previewToken });
    expect(forecast.get('Set-Cookie')).toBeUndefined();
    expect(await getHistory(...participantIds)).toEqual([]);
    expect(await getRoles(...participantIds)).toEqual(rolesBefore);
    expect(await getSignIns(previous.id)).toEqual(signInsBefore);

    const confirmed = await confirm(input, previewToken).expect(201, result);
    expect(confirmed.get('Set-Cookie')).toBeUndefined();
    expect(await getWorkingDays(...participantIds)).toEqual(daysBefore);
    expect(await getHistory(...participantIds)).toEqual([
      {
        id: expect.any(String),
        actor_id: actors.director.id,
        user_id: successor.id,
        previous_user_id: previous.id,
        start_date: null,
        end_date: null,
        created_at: expect.any(Date),
      },
    ]);
    expect(await getSignIns(previous.id)).toEqual(
      signInsBefore.map((signIn) => ({
        ...signIn,
        sessionRevokedAt: expect.any(Date),
        refreshRevokedAt: expect.any(Date),
      })),
    );

    await archive(actors.deputy.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    const refresh = await http()
      .post('/auth/refresh')
      .set('Cookie', secondSignIn.refreshCookie)
      .expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    expect(refresh.get('Set-Cookie')).toBeUndefined();
    await archive(actors.teacher.accessToken).expect(200, []);
    await profile(actors.teacher.accessToken).expect(200, {
      ...successor,
      login: null,
    });

    const renewed = await login(app, previous.email, 'password');
    await profile(renewed.accessToken).expect(200, {
      ...previous,
      login: null,
    });
  });

  it('требует входа и запрещает управление завучами без роли директора или администратора', async () => {
    for (const pending of [
      http().get(path),
      http().post(`${path}/preview`),
      http().post(path),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    const userId = actors.parent.id;
    const before = await getRoles(userId);
    const deputy = await seedAdult('access', ['deputy']);
    const { accessToken } = await login(app, deputy.email, 'password');
    for (const pending of [
      list({}, accessToken),
      preview({ userId }, accessToken),
      confirm({ userId }, 'a'.repeat(64), actors.parent.accessToken),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getRoles(userId)).toEqual(before);
    expect(await getHistory(userId)).toEqual([]);
  });

  it('запрещает назначить себя с UUID в верхнем регистре при передаче и замещении', async () => {
    const { today } = await schoolDates();
    const actor = await seedAdult('self', ['admin']);
    const { accessToken } = await login(app, actor.email, 'password');
    const before = await getRoles(actor.id);
    for (const fields of [
      { previousUserId: actors.parent.id },
      { startDate: today, endDate: today },
    ]) {
      await preview(
        { userId: actor.id.toUpperCase(), ...fields },
        accessToken,
      ).expect(403, {
        statusCode: 403,
        message: 'Нельзя назначить завучем себя',
        error: 'Forbidden',
      });
    }
    expect(await getRoles(actor.id)).toEqual(before);
    expect(await getHistory(actor.id)).toEqual([]);
  });

  it('фильтрует список бессрочных назначений, ищет по ФИО и делит отсортированную выдачу на страницы', async () => {
    const first = await seedAdult('filter-a', ['deputy', 'parent'], 'Берёзова');
    const second = await seedAdult(
      'filter-b',
      ['teacher', 'deputy'],
      'Березовская',
    );
    const deleted = await seedAdult('filter-deleted', ['deputy'], 'Березина');
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    await seedAdult('filter-regular', ['parent'], 'Березкина');
    await seedAdult('filter-pupil', ['student', 'deputy'], 'Березникова');

    const search = '  берез  ир  ';
    for (const [page, person] of [
      [1, first],
      [2, second],
    ] as const) {
      await list({ search, page, limit: 1 }, actors.admin.accessToken).expect(
        200,
        {
          items: [{ user: person, status: 'permanent', ...permanent }],
          total: 2,
          page,
          limit: 1,
        },
      );
    }
    await list({ search, page: 3, limit: 1 }).expect(200, {
      items: [],
      total: 2,
      page: 3,
      limit: 1,
    });
    await list({ search: 'несуществующий@school.test' }).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
  });

  it.each([
    [{ role: 'deputy' }, 'property role should not exist'],
    [{ page: 0 }, 'page must not be less than 1'],
    [{ limit: 101 }, 'limit must not be greater than 100'],
    [{ search: ['вера', 'иванова'] }, 'search must be a string'],
  ])('отклоняет параметры списка %j', async (query, message) => {
    await list(query).expect(400, {
      statusCode: 400,
      message: [message],
      error: 'Bad Request',
    });
  });

  it('создаёт по подтверждению только завуча с нормализованным профилем и проверяет пароль', async () => {
    const accessToken = actors.admin.accessToken;
    const input = {
      newUser: {
        email: ` ${newEmail.toUpperCase()} `,
        name: ' Анна ',
        lastName: ' Крылова ',
        middleName: null,
      },
    };
    const result = {
      previous: null,
      successor: {
        id: null,
        email: newEmail,
        name: 'Анна',
        lastName: 'Крылова',
        middleName: null,
        roles: ['deputy'],
      },
      ...permanent,
    };
    const findAccount = () =>
      db.select({ id: users.id }).from(users).where(eq(users.email, newEmail));
    const { body }: { body: unknown } = await preview(
      input,
      accessToken,
    ).expect(200);
    const previewToken = readPreviewToken(body);
    expect(body).toEqual({ ...result, previewToken });
    await confirm(input, previewToken, accessToken).expect(400, {
      statusCode: 400,
      message: 'Укажите пароль нового пользователя',
      error: 'Bad Request',
    });
    await confirm(
      { ...input, password: 'a'.repeat(65) },
      previewToken,
      accessToken,
    ).expect(400, {
      statusCode: 400,
      message: ['password must be shorter than or equal to 64 characters'],
      error: 'Bad Request',
    });
    expect(await findAccount()).toEqual([]);

    const password = ' Секрет-нового-завуча ';
    const created = await confirm(
      { ...input, password },
      previewToken,
      accessToken,
    ).expect(201);
    const [account] = await findAccount();
    expect(account).toBeDefined();
    const successor = { ...result.successor, id: account.id };
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual({ ...result, successor });
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(await getWorkingDays(account.id)).toEqual([]);
    const entry = await login(app, newEmail, password);
    await profile(entry.accessToken).expect(200, { ...successor, login: null });
  });

  it('отклоняет занятый email и при прогнозе, и при вставке после прогноза', async () => {
    const input = {
      newUser: {
        email: emailFor('occupied'),
        name: 'Вера',
        lastName: 'Лукина',
      },
    };
    const token = await tokenFor(input);
    const occupied = await seedAdult('occupied', ['parent']);
    const before = await getRoles(occupied.id);
    await preview(input).expect(409, {
      statusCode: 409,
      message: 'Пользователь с таким email уже существует',
      error: 'Conflict',
    });
    const denied = await confirm(
      { ...input, password: 'password' },
      token,
    ).expect(409, {
      statusCode: 409,
      message: 'Пользователь с таким email уже существует',
      error: 'Conflict',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getRoles(occupied.id)).toEqual(before);
    expect(await getHistory(occupied.id)).toEqual([]);
  });

  it('сохраняет бывшего без ролей в списке и повторно назначает по найденному ID', async () => {
    const former = await seedAdult('returning', ['deputy']);
    const otherDeputy = await seedAdult('unrelated', ['deputy']);
    const target = await seedAdult('replacement', ['parent']);
    const unrelatedBefore = await getRoles(otherDeputy.id);
    const transfer = { userId: target.id, previousUserId: former.id };
    await confirm(transfer, await tokenFor(transfer)).expect(201);
    expect(await getRoles(former.id)).toEqual([]);
    expect(await getRoles(otherDeputy.id)).toEqual(unrelatedBefore);
    const denied = await http()
      .post('/auth/login')
      .send({ identifier: former.email, password: 'password' })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
    expect(denied.get('Set-Cookie')).toBeUndefined();

    await list({ search: former.email }).expect(200, {
      items: [
        { user: { ...former, roles: [] }, status: 'former', ...permanent },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    const input = { userId: former.id };
    await confirm(input, await tokenFor(input)).expect(201, {
      previous: null,
      successor: former,
      ...permanent,
    });
    const entry = await login(app, former.email, 'password');
    await archive(entry.accessToken).expect(200, []);
  });

  it('даёт временные права по прежнему входу с первого по последний день и разрешает новое назначение после срока', async () => {
    const regular = await seedAdult('permanent', ['deputy']);
    const substitute = await seedAdult('temporary', ['teacher', 'parent']);
    const { accessToken } = await login(app, substitute.email, 'password');
    const { yesterday, today, tomorrow } = await schoolDates();
    const userId = substitute.id;
    const scheduled = { userId, startDate: tomorrow, endDate: tomorrow };
    const successor = { ...substitute, roles: ['teacher', 'deputy', 'parent'] };
    const before = await getSignIns(userId);
    const deputyRole = and(
      eq(users_roles.user_id, userId),
      eq(users_roles.role, 'deputy'),
    );
    const moveTerm = (start_date: string, end_date: string) =>
      db.update(users_roles).set({ start_date, end_date }).where(deputyRole);
    const checkAccess = async (
      status: 'scheduled' | 'temporary' | 'former',
      startDate: string | null,
      endDate: string | null,
    ) => {
      const active = status === 'temporary';
      const user = active ? successor : substitute;
      await list({ search: substitute.email }).expect(200, {
        items: [{ user, status, startDate, endDate }],
        total: 1,
        page: 1,
        limit: 20,
      });
      const currentProfile = { ...user, login: null };
      await profile(accessToken).expect(200, currentProfile);
      await http()
        .get('/users')
        .set('Authorization', bearer(actors.director.accessToken))
        .query({ role: 'deputy', search: substitute.email })
        .expect(200, {
          items: active ? [currentProfile] : [],
          total: active ? 1 : 0,
          page: 1,
          limit: 20,
        });
      if (active) {
        await archive(accessToken).expect(200, []);
      } else {
        await archive(accessToken).expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
    };

    const token = await tokenFor(scheduled);
    await confirm(scheduled, token).expect(201, {
      previous: null,
      successor,
      startDate: tomorrow,
      endDate: tomorrow,
    });
    await checkAccess('scheduled', tomorrow, tomorrow);
    await confirm(scheduled, token).expect(409, {
      statusCode: 409,
      message:
        'У пользователя уже есть действующее или запланированное назначение завучем',
      error: 'Conflict',
    });
    const scheduledHistory = await getHistory(userId);
    expect(scheduledHistory).toEqual([
      expect.objectContaining({
        actor_id: actors.director.id,
        user_id: userId,
        previous_user_id: null,
        start_date: tomorrow,
        end_date: tomorrow,
      }),
    ]);

    // Сдвигаем даты роли относительно календаря PostgreSQL, сохраняя выданный вход.
    await moveTerm(today, tomorrow);
    await checkAccess('temporary', today, tomorrow);
    await preview({ userId: actors.parent.id, previousUserId: userId }).expect(
      409,
      {
        statusCode: 409,
        message: 'У прежнего завуча нет постоянного назначения',
        error: 'Conflict',
      },
    );
    await moveTerm(yesterday, today);
    await checkAccess('temporary', yesterday, today);
    await moveTerm(yesterday, yesterday);
    await checkAccess('former', null, null);
    expect(await getSignIns(userId)).toEqual(before);

    const repeat = { userId, startDate: today, endDate: today };
    await confirm(repeat, await tokenFor(repeat)).expect(201, {
      previous: null,
      successor,
      startDate: today,
      endDate: today,
    });
    expect(
      (await getRoles(userId)).filter(({ role }) => role === 'deputy'),
    ).toEqual([
      {
        user_id: userId,
        role: 'deputy',
        start_date: today,
        end_date: today,
        created_at: expect.any(Date),
      },
    ]);
    expect(await getHistory(userId)).toEqual([
      ...scheduledHistory,
      expect.objectContaining({
        previous_user_id: null,
        start_date: today,
        end_date: today,
      }),
    ]);
    await archive(accessToken).expect(200, []);
    await list({ search: regular.email }).expect(200, {
      items: [{ user: regular, status: 'permanent', ...permanent }],
      total: 1,
      page: 1,
      limit: 20,
    });
  });

  it('различает неверные формы получателя, лишние поля и недопустимые даты', async () => {
    const userId = actors.parent.id;
    const newUser = {
      email: emailFor('invalid'),
      name: 'Вера',
      lastName: 'Крылова',
    };
    const { today, yesterday, tomorrow } = await schoolDates();
    const before = await getRoles(userId);
    const cases = [
      [{}, 'Укажите одного преемника: существующего или нового пользователя'],
      [
        { userId, newUser },
        'Укажите одного преемника: существующего или нового пользователя',
      ],
      [{ userId: null }, ['userId must be a UUID']],
      [
        { userId, previousUserId: 'invalid' },
        ['previousUserId must be a UUID'],
      ],
      [
        { userId, previousUserId: userId.toUpperCase() },
        'Прежний завуч и преемник должны быть разными пользователями',
      ],
      [
        { newUser: null },
        [
          'newUser must be an object',
          'nested property newUser must be either object or array',
        ],
      ],
      [
        { newUser: { ...newUser, password: 'password', role: 'deputy' } },
        [
          'newUser.property password should not exist',
          'newUser.property role should not exist',
        ],
      ],
      [
        { userId, password: 'password' },
        ['property password should not exist'],
      ],
      [
        { userId, constructor: 'extra' },
        ['property constructor should not exist'],
      ],
      [
        { newUser: { ...newUser, constructor: 'extra' } },
        ['newUser.property constructor should not exist'],
      ],
      [{ userId, startDate: today }, 'Укажите обе даты временного назначения'],
      [
        { userId, startDate: null, endDate: today },
        ['startDate must match /^\\d{4}-\\d{2}-\\d{2}$/ regular expression'],
      ],
      [
        { userId, startDate: tomorrow, endDate: today },
        'Срок назначения завуча указан неверно',
      ],
      [
        { userId, startDate: '2099-02-29', endDate: '2099-03-01' },
        'Срок назначения завуча указан неверно',
      ],
      [
        { userId, startDate: yesterday, endDate: today },
        'Дата начала назначения не может быть раньше сегодняшнего дня',
      ],
      [
        {
          userId,
          previousUserId: actors.admin.id,
          startDate: today,
          endDate: today,
        },
        'При временном назначении прежний завуч сохраняет свою роль',
      ],
    ] as const;
    for (const [input, message] of cases) {
      await preview(input).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    }
    await post(path, { userId }).expect(400, {
      statusCode: 400,
      message: ['previewToken must match /^[0-9a-f]{64}$/ regular expression'],
      error: 'Bad Request',
    });
    await confirm({ userId }, 'A'.repeat(64)).expect(400, {
      statusCode: 400,
      message: ['previewToken must match /^[0-9a-f]{64}$/ regular expression'],
      error: 'Bad Request',
    });
    await confirm(
      { userId, password: 'password' },
      await tokenFor({ userId }),
    ).expect(400, {
      statusCode: 400,
      message: 'Пароль можно указать только для нового пользователя',
      error: 'Bad Request',
    });
    expect(await getRoles(userId)).toEqual(before);
    expect(await getHistory(userId)).toEqual([]);
    expect(await db.$count(users, eq(users.email, newUser.email))).toBe(0);
  });

  it.each([
    ['преемника', 'successor', 'Пользователь не найден'],
    ['прежнего завуча', 'previous', 'Прежний завуч не найден'],
  ] as const)(
    'отклоняет новый предпросмотр и старое подтверждение после блокировки %s',
    async (_label, participant, message) => {
      const previous = await seedAdult(`blocked-${participant}-previous`, [
        'deputy',
        'teacher',
      ]);
      const successor = await seedAdult(`blocked-${participant}-successor`, [
        'teacher',
      ]);
      await login(app, previous.email, 'password');
      const input = { userId: successor.id, previousUserId: previous.id };
      const token = await tokenFor(input);
      const userId = participant === 'previous' ? previous.id : successor.id;
      await post('/account-blocks', { userId }).expect(201);

      const ids = [previous.id, successor.id];
      const roles = await getRoles(...ids);
      const history = await getHistory(...ids);
      const signIns = await getSignIns(previous.id);
      await preview(input).expect(404, {
        statusCode: 404,
        message,
        error: 'Not Found',
      });
      await confirm(input, token).expect(404, {
        statusCode: 404,
        message,
        error: 'Not Found',
      });
      expect(await getRoles(...ids)).toEqual(roles);
      expect(await getHistory(...ids)).toEqual(history);
      expect(await getSignIns(previous.id)).toEqual(signIns);
    },
  );

  it('отклоняет ученика, отсутствующего, удалённого и взрослого без ролей и истории', async () => {
    const deleted = await seedAdult('deleted', ['parent']);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    const empty = await seedAdult('empty', []);
    await preview({ userId: actors.student.id }).expect(400, {
      statusCode: 400,
      message: 'Завучем можно назначить только взрослого',
      error: 'Bad Request',
    });
    for (const userId of [randomUUID(), deleted.id, empty.id]) {
      await preview({ userId }).expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
    }
    await preview({
      userId: actors.parent.id,
      previousUserId: deleted.id,
    }).expect(404, {
      statusCode: 404,
      message: 'Прежний завуч не найден',
      error: 'Not Found',
    });
    const permanentDeputy = await seedAdult('duplicate', ['deputy']);
    await preview({ userId: permanentDeputy.id }).expect(409, {
      statusCode: 409,
      message:
        'У пользователя уже есть действующее или запланированное назначение завучем',
      error: 'Conflict',
    });
    expect(
      await getHistory(
        actors.student.id,
        deleted.id,
        empty.id,
        permanentDeputy.id,
      ),
    ).toEqual([]);
  });

  it('не выдаёт роль завуча через создание взрослого', async () => {
    const token = actors.admin.accessToken;
    await post(
      '/users/adults',
      {
        email: legacyEmail,
        name: 'Анна',
        lastName: 'Соколова',
        password: 'password',
        role: 'deputy',
      },
      token,
    ).expect(400, {
      statusCode: 400,
      message: ['role must be one of the following values: parent, teacher'],
      error: 'Bad Request',
    });
    expect(await db.$count(users, eq(users.email, legacyEmail))).toBe(0);
  });

  it('привязывает прогноз к автору, получателю, ролям, ФИО и датам', async () => {
    const target = await seedAdult('stale', ['parent']);
    const other = await seedAdult('stale-other', ['parent']);
    const { today } = await schoolDates();
    const input = { userId: target.id };
    const token = await tokenFor(input);
    for (const [body, accessToken] of [
      [input, actors.admin.accessToken],
      [{ userId: other.id }, actors.director.accessToken],
      [
        { ...input, startDate: today, endDate: today },
        actors.director.accessToken,
      ],
    ] as const) {
      await confirm(body, token, accessToken).expect(409, {
        statusCode: 409,
        message: 'Предварительный просмотр устарел',
        error: 'Conflict',
      });
    }
    await db
      .update(users)
      .set({ middle_name: 'Павловна' })
      .where(eq(users.id, target.id));
    await confirm(input, token).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    const currentToken = await tokenFor(input);
    await db
      .insert(users_roles)
      .values({ user_id: target.id, role: 'teacher' });
    const before = await getRoles(target.id, other.id);
    const denied = await confirm(input, currentToken).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getRoles(target.id, other.id)).toEqual(before);
    expect(await getHistory(target.id, other.id)).toEqual([]);
  });

  it('отклоняет старый прогноз после передачи роли туда и обратно', async () => {
    const previous = await seedAdult('round-source', ['deputy', 'parent']);
    const successor = await seedAdult('round-target', ['teacher']);
    const forward = { previousUserId: previous.id, userId: successor.id };
    const backward = { previousUserId: successor.id, userId: previous.id };
    const token = await tokenFor(forward);
    await confirm(forward, token).expect(201);
    await confirm(backward, await tokenFor(backward)).expect(201);
    const before = await getRoles(previous.id, successor.id);
    const history = await getHistory(previous.id, successor.id);
    expect(history).toHaveLength(2);
    await confirm(forward, token).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    expect(await getRoles(previous.id, successor.id)).toEqual(before);
    expect(await getHistory(previous.id, successor.id)).toEqual(history);
  });

  it('разрешает администратору с совмещением передать свою роль завуча', async () => {
    const actor = await seedAdult('self-transfer', ['admin', 'deputy']);
    const successor = await seedAdult('self-transfer-target', ['parent']);
    const { accessToken } = await login(app, actor.email, 'password');
    const transfer = { userId: successor.id, previousUserId: actor.id };
    await confirm(
      transfer,
      await tokenFor(transfer, accessToken),
      accessToken,
    ).expect(201, {
      previous: { ...actor, roles: ['admin'] },
      successor: { ...successor, roles: ['deputy', 'parent'] },
      ...permanent,
    });
    expect(await getHistory(successor.id)).toEqual([
      expect.objectContaining({
        actor_id: actor.id,
        previous_user_id: actor.id,
      }),
    ]);
  });

  it('проверяет право автора после ожидания блокировки', async () => {
    const actor = await seedAdult('revoked-actor', ['admin', 'teacher']);
    const successor = await seedAdult('revoked-target', ['parent']);
    const input = { userId: successor.id };
    const { accessToken } = await login(app, actor.email, 'password');
    const token = await tokenFor(input, accessToken);
    const before = await getRoles(successor.id);
    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, successor.id))
          .for('update');
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, actor.id),
              eq(users_roles.role, 'admin'),
            ),
          );
      },
      [
        confirm(input, token, accessToken)
          .expect('Content-Type', /json/)
          .expect(403, {
            statusCode: 403,
            message: 'Назначать завуча может директор или администратор',
            error: 'Forbidden',
          }),
      ],
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getRoles(successor.id)).toEqual(before);
    expect(await getHistory(successor.id)).toEqual([]);
  }, 10_000);

  it('подтверждает одно назначение в очереди из двух запросов', async () => {
    const successor = await seedAdult('race', ['teacher']);
    const userId = successor.id;
    const input = { userId };
    const token = await tokenFor(input);
    const before = await getRoles(userId);
    const responses = await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userId))
          .for('update'),
      [
        confirm(input, token)
          .expect('Content-Type', /json/)
          .expect(201, {
            previous: null,
            successor: { ...successor, roles: ['teacher', 'deputy'] },
            ...permanent,
          }),
        confirm(input, token).expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message:
            'У пользователя уже есть действующее или запланированное назначение завучем',
          error: 'Conflict',
        }),
      ],
    );
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getRoles(userId)).toEqual([
      ...before,
      {
        user_id: userId,
        role: 'deputy',
        start_date: null,
        end_date: null,
        created_at: expect.any(Date),
      },
    ]);
    expect(await getHistory(userId)).toEqual([
      {
        id: expect.any(String),
        actor_id: actors.director.id,
        user_id: userId,
        previous_user_id: null,
        start_date: null,
        end_date: null,
        created_at: expect.any(Date),
      },
    ]);
  }, 10_000);

  it('откатывает обе роли и отзыв входа при отказе PostgreSQL записать историю', async () => {
    const previous = await seedAdult('rollback-source', ['deputy', 'parent']);
    const successor = await seedAdult('rollback-target', ['teacher']);
    const entry = await login(app, previous.email, 'password');
    const ids = [previous.id, successor.id];
    const input = { userId: successor.id, previousUserId: previous.id };
    const [rolesBefore, sessionsBefore] = await Promise.all([
      getRoles(...ids),
      getSignIns(previous.id),
    ]);
    await rejectTableWrites(
      db,
      deputy_appointments,
      'deputies_test_reject_history',
      eq(deputy_appointments.user_id, successor.id),
    );
    const denied = await confirm(input, await tokenFor(input)).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getRoles(...ids)).toEqual(rolesBefore);
    expect(await getSignIns(previous.id)).toEqual(sessionsBefore);
    expect(await getHistory(...ids)).toEqual([]);
    await archive(entry.accessToken).expect(200, []);
  });

  it('закрепляет в PostgreSQL согласованность участников и дат', async () => {
    const { id: userId } = await seedAdult('constraints', []);
    const { today, tomorrow } = await schoolDates();
    for (const role of [
      { role: 'deputy', start_date: today },
      { role: 'deputy', end_date: today },
      { role: 'deputy', start_date: tomorrow, end_date: today },
      { role: 'teacher', start_date: today, end_date: tomorrow },
    ] as const) {
      await expect(
        db.insert(users_roles).values({ user_id: userId, ...role }),
      ).rejects.toMatchObject({
        cause: { code: '23514', constraint: 'users_roles_deputy_dates' },
      });
    }
    for (const [fields, constraint] of [
      [{ actor_id: userId }, 'deputy_appointments_distinct_actor'],
      [{ previous_user_id: userId }, 'deputy_appointments_distinct_previous'],
      [{ end_date: today }, 'deputy_appointments_dates'],
      [{ start_date: tomorrow, end_date: today }, 'deputy_appointments_dates'],
      [
        {
          previous_user_id: actors.admin.id,
          start_date: today,
          end_date: tomorrow,
        },
        'deputy_appointments_dates',
      ],
    ] as const) {
      await expect(
        db
          .insert(deputy_appointments)
          .values({ user_id: userId, actor_id: actors.director.id, ...fields }),
      ).rejects.toMatchObject({
        cause: { code: '23514', constraint },
      });
    }
    expect(await getRoles(userId)).toEqual([]);
    expect(await getHistory(userId)).toEqual([]);
  });
});
