import { hashPassword } from '@/common/security/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type NewUser,
  type Role,
  sessions,
  teacher_working_days,
  users,
  users_roles,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, notInArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockTable,
  login,
  rejectTableWrites,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const prefix = 'users-roles';
const password = 'password';
const weekdays: Weekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
];
const email = (label: string) => `${prefix}-${label}@school.test`;

describe('Выдача ролей пользователям (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  let refusalTargetId: string;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${actors[role].accessToken}`;
  const post = (userId: string, body: object, bearer?: string) => {
    const pending = http().post(`/users/${userId}/roles`).send(body);
    return bearer ? pending.set('Authorization', bearer) : pending;
  };

  const getStoredRoles = (userId: string) =>
    db
      .select({ role: users_roles.role, createdAt: users_roles.created_at })
      .from(users_roles)
      .where(eq(users_roles.user_id, userId))
      .orderBy(users_roles.role);

  const getStoredDays = (userId: string) =>
    db
      .select({
        weekday: teacher_working_days.weekday,
        createdAt: teacher_working_days.created_at,
      })
      .from(teacher_working_days)
      .where(eq(teacher_working_days.teacher_id, userId))
      .orderBy(teacher_working_days.weekday);

  const getAssignments = (userId: string) =>
    Promise.all([getStoredRoles(userId), getStoredDays(userId)]);
  const getRoleNames = async (id: string) =>
    (await getStoredRoles(id)).map(({ role }) => role);
  const getWeekdays = async (id: string) =>
    (await getStoredDays(id)).map(({ weekday }) => weekday);

  const createUser = async (
    label: string,
    roles: Role[],
    fields: Partial<NewUser> = {},
  ) => {
    const [profile] = await db
      .insert(users)
      .values({
        email: email(label),
        password_hash: passwordHash,
        name: 'Вера',
        last_name: 'Яковлева',
        ...fields,
      })
      .returning({
        id: users.id,
        email: users.email,
        login: users.login,
        name: users.name,
        middleName: users.middle_name,
        lastName: users.last_name,
      });
    extraUserIds.push(profile.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: profile.id, role })));
    }
    return profile;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
    refusalTargetId = (await createUser('refusal', ['parent'])).id;
  });

  afterAll(async () => {
    await deleteUsersByIds(db, extraUserIds);
    await deleteTestUsers(db, actors);
    await app.close();
  });

  it('выдаёт учителю роль родителя от имени завуча и сохраняет доступ и график', async () => {
    const { id } = actors.teacher;
    const weekdays: Weekday[] = ['tuesday', 'thursday'];
    const removedDays = await db
      .delete(teacher_working_days)
      .where(
        and(
          eq(teacher_working_days.teacher_id, id),
          notInArray(teacher_working_days.weekday, weekdays),
        ),
      )
      .returning();
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, id), eq(users_roles.role, 'parent')),
        );
      await db
        .insert(teacher_working_days)
        .values(removedDays)
        .onConflictDoNothing();
    });

    const getAccount = () => db.select().from(users).where(eq(users.id, id));
    const getSessions = () =>
      db
        .select()
        .from(sessions)
        .where(eq(sessions.user_id, id))
        .orderBy(sessions.id);
    const [accountBefore, sessionsBefore, rolesBefore, daysBefore] =
      await Promise.all([
        getAccount(),
        getSessions(),
        getStoredRoles(id),
        getStoredDays(id),
      ]);

    const profile = {
      id,
      email: `${prefix}-teacher@school.test`,
      login: null,
      name: 'Анна',
      middleName: 'Сергеевна',
      lastName: 'Иванова',
      roles: ['teacher', 'parent'],
    };
    const granted = await post(id, { role: 'parent' }, auth('deputy')).expect(
      201,
      profile,
    );
    expect(granted.get('Set-Cookie')).toBeUndefined();

    expect(await getStoredRoles(id)).toEqual([
      ...rolesBefore,
      { role: 'parent', createdAt: expect.any(Date) },
    ]);
    expect(await getStoredDays(id)).toEqual(daysBefore);
    expect(await getAccount()).toEqual(accountBefore);
    expect(await getSessions()).toEqual(sessionsBefore);

    await http()
      .get('/users/me')
      .set('Authorization', auth('teacher'))
      .expect(200, profile);
    await http()
      .get('/teacher-working-days/me')
      .set('Authorization', auth('teacher'))
      .expect(200, {
        teacherId: id,
        name: profile.name,
        middleName: profile.middleName,
        lastName: profile.lastName,
        weekdays,
      });
  });

  it('после выдачи роли учителя открывает родителю рабочие дни по прежнему токену', async () => {
    const parent = await createUser('new-teacher', ['parent']);
    const { id } = parent;
    const { accessToken } = await login(app, email('new-teacher'), password);
    const bearer = `Bearer ${accessToken}`;

    await http()
      .get('/teacher-working-days/me')
      .set('Authorization', bearer)
      .expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });

    const profile = { ...parent, roles: ['teacher', 'parent'] };
    const granted = await post(id, { role: 'teacher' }, auth('admin')).expect(
      201,
      profile,
    );
    expect(granted.get('Set-Cookie')).toBeUndefined();
    await http()
      .get('/users/me')
      .set('Authorization', bearer)
      .expect(200, profile);
    await http()
      .get('/teacher-working-days/me')
      .set('Authorization', bearer)
      .expect(200, {
        teacherId: id,
        name: profile.name,
        middleName: profile.middleName,
        lastName: profile.lastName,
        weekdays,
      });
    expect(await getRoleNames(id)).toEqual(profile.roles);
    expect(await getWeekdays(id)).toEqual(weekdays);
  });

  it.each([
    ['deputy', 'teacher', ['teacher', 'deputy']],
    ['deputy', 'parent', ['deputy', 'parent']],
    ['director', 'teacher', ['teacher', 'director']],
    ['director', 'parent', ['director', 'parent']],
    ['admin', 'teacher', ['admin', 'teacher']],
    ['admin', 'parent', ['admin', 'parent']],
  ] as const)(
    'разрешает %s выдать себе роль %s по UUID в верхнем регистре',
    async (actor, role, roles) => {
      const { id } = actors[actor];
      onTestFinished(async () => {
        await db
          .delete(teacher_working_days)
          .where(eq(teacher_working_days.teacher_id, id));
        await db
          .delete(users_roles)
          .where(and(eq(users_roles.user_id, id), eq(users_roles.role, role)));
      });
      const granted = await post(
        id.toUpperCase(),
        { role },
        auth(actor),
      ).expect(201);
      const body: unknown = granted.body;
      expect(body).toEqual(expect.objectContaining({ id, roles }));
      expect(granted.get('Set-Cookie')).toBeUndefined();
      expect(await getRoleNames(id)).toEqual(roles);
    },
  );

  it('требует входа для выдачи роли', async () => {
    const before = await getAssignments(refusalTargetId);
    const denied = await post(refusalTargetId, { role: 'teacher' }).expect(
      401,
      {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      },
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getAssignments(refusalTargetId)).toEqual(before);
  });

  it.each(['student', 'parent', 'teacher'] as const)(
    'отклоняет запрос на выдачу от пользователя с ролью %s',
    async (actor) => {
      const before = await getAssignments(refusalTargetId);
      const denied = await post(
        refusalTargetId,
        { role: 'teacher' },
        auth(actor),
      ).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
      expect(await getAssignments(refusalTargetId)).toEqual(before);
    },
  );

  it.each([
    ['неизвестную роль', { role: 'unknown' }],
    ['отсутствие роли', {}],
    ['null вместо роли', { role: null }],
    ['массив вместо роли', { role: ['parent', 'teacher'] }],
    ['роль ученика', { role: 'student' }],
    ['роль завуча', { role: 'deputy' }],
    ['роль директора', { role: 'director' }],
    ['роль администратора', { role: 'admin' }],
  ])('отклоняет %s', async (_label, body) => {
    const before = await getAssignments(refusalTargetId);
    await post(refusalTargetId, body, auth('deputy')).expect(400, {
      statusCode: 400,
      message: ['role must be one of the following values: parent, teacher'],
      error: 'Bad Request',
    });
    expect(await getAssignments(refusalTargetId)).toEqual(before);
  });

  it.each([
    [
      'неверный UUID',
      'not-a-uuid',
      { role: 'teacher' },
      'Validation failed (uuid is expected)',
    ],
    [
      'лишнее поле',
      undefined,
      { role: 'teacher', roles: ['admin'] },
      ['property roles should not exist'],
    ],
    [
      'лишний constructor',
      undefined,
      { role: 'teacher', constructor: 'extra' },
      ['property constructor should not exist'],
    ],
  ] as const)('отклоняет %s', async (_label, id, body, message) => {
    const before = await getAssignments(refusalTargetId);
    await post(id ?? refusalTargetId, body, auth('deputy')).expect(400, {
      statusCode: 400,
      message,
      error: 'Bad Request',
    });
    expect(await getAssignments(refusalTargetId)).toEqual(before);
  });

  it.each([
    ['отсутствующей записи', () => randomUUID()],
    [
      'удалённой записи',
      async () =>
        (await createUser('deleted', ['parent'], { deleted_at: new Date() }))
          .id,
    ],
    ['записи без ролей', async () => (await createUser('roleless', [])).id],
  ] as const)('возвращает 404 для %s', async (_label, targetId) => {
    const id = await targetId();
    const before = await getAssignments(id);
    await post(id, { role: 'teacher' }, auth('deputy')).expect(404, {
      statusCode: 404,
      message: 'Пользователь не найден',
      error: 'Not Found',
    });
    expect(await getAssignments(id)).toEqual(before);
  });

  it.each([
    [
      'школьным логином и ролью родителя',
      'school-login',
      ['parent'],
      { email: null, login: 'users.roles.school' },
    ],
    ['email и ролями ученика и родителя', 'mixed', ['student', 'parent'], {}],
  ] satisfies [string, string, Role[], Partial<NewUser>][])(
    'запрещает выдачу роли пользователю с %s',
    async (_label, key, roles, fields) => {
      const { id } = await createUser(key, roles, fields);
      const before = await getAssignments(id);
      await post(id, { role: 'teacher' }, auth('deputy')).expect(400, {
        statusCode: 400,
        message: 'Роль можно добавить только взрослому',
        error: 'Bad Request',
      });
      expect(await getAssignments(id)).toEqual(before);
    },
  );

  it('администратор выдаёт другому пользователю роль родителя и сохраняет пустой график', async () => {
    const teacher = await createUser('empty-schedule', ['teacher']);
    const response = await post(
      teacher.id,
      { role: 'parent' },
      auth('admin'),
    ).expect(201, {
      ...teacher,
      roles: ['teacher', 'parent'],
    });
    expect(response.get('Set-Cookie')).toBeUndefined();
    expect(await getRoleNames(teacher.id)).toEqual(['teacher', 'parent']);
    expect(await getStoredDays(teacher.id)).toEqual([]);
  });

  it.each([
    ['пустой', []],
    ['частичный', ['wednesday']],
  ] satisfies [string, Weekday[]][])(
    'сохраняет %s график при повторной выдаче себе роли учителя',
    async (_label, days) => {
      const key = `conflict-${days.length}`;
      const { id } = await createUser(key, ['deputy', 'teacher']);
      const { accessToken } = await login(app, email(key), password);
      if (days.length > 0) {
        await db
          .insert(teacher_working_days)
          .values(days.map((weekday) => ({ teacher_id: id, weekday })));
      }
      const before = await getAssignments(id);
      const denied = await post(
        id,
        { role: 'teacher' },
        `Bearer ${accessToken}`,
      ).expect(409, {
        statusCode: 409,
        message: 'У пользователя уже есть эта роль',
        error: 'Conflict',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
      expect(await getAssignments(id)).toEqual(before);
    },
  );

  it.each([
    ['деактивации', 'inactive'],
    ['потере роли завуча', 'revoked'],
  ] as const)(
    'отказывает при %s выдающего после guard',
    async (_label, change) => {
      const { id } = await createUser(change, ['parent', 'deputy']);
      const { accessToken } = await login(app, email(change), password);
      const before = await getAssignments(refusalTargetId);
      // Guard видит старые строки, а запись ждёт завершения транзакции.
      const [denied] = await runWithLock(
        db,
        async (tx) => {
          if (change === 'inactive') {
            await tx
              .update(users)
              .set({ deleted_at: new Date() })
              .where(eq(users.id, id));
          } else {
            await tx
              .delete(users_roles)
              .where(
                and(
                  eq(users_roles.user_id, id),
                  eq(users_roles.role, 'deputy'),
                ),
              );
          }
        },
        [
          post(
            refusalTargetId,
            { role: 'teacher' },
            `Bearer ${accessToken}`,
          ).expect(403, {
            statusCode: 403,
            message: 'Forbidden resource',
            error: 'Forbidden',
          }),
        ],
      );
      expect(denied.get('Set-Cookie')).toBeUndefined();
      expect(await getAssignments(refusalTargetId)).toEqual(before);
    },
    10_000,
  );

  it('при двух одновременных выдачах записывает роль и пять дней один раз', async () => {
    const parent = await createUser('race', ['parent']);
    const { id } = parent;
    const rolesBefore = await getStoredRoles(id);
    const responses = await runWithLock(db, lockTable(users), [
      post(id, { role: 'teacher' }, auth('director')),
      post(id, { role: 'teacher' }, auth('admin')),
    ]);
    const [granted, denied] = responses.sort((a, b) => a.status - b.status);
    expect([granted.status, denied.status]).toEqual([201, 409]);
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    const successBody: unknown = granted.body;
    expect(successBody).toEqual({ ...parent, roles: ['teacher', 'parent'] });
    const conflictBody: unknown = denied.body;
    expect(conflictBody).toEqual({
      statusCode: 409,
      message: 'У пользователя уже есть эта роль',
      error: 'Conflict',
    });
    expect(await getStoredRoles(id)).toEqual([
      { role: 'teacher', createdAt: expect.any(Date) },
      ...rolesBefore,
    ]);
    expect(await getWeekdays(id)).toEqual(weekdays);
  }, 10_000);

  it('откатывает выдачу роли учителя при сбое вставки рабочих дней', async () => {
    const { id } = await createUser('rollback', ['parent']);
    const before = await getAssignments(id);
    await rejectTableWrites(
      db,
      teacher_working_days,
      'users_roles_test_reject_tuesday',
      and(
        eq(teacher_working_days.teacher_id, id),
        eq(teacher_working_days.weekday, 'tuesday'),
      ),
    );

    const denied = await post(id, { role: 'teacher' }, auth('deputy')).expect(
      400,
      {
        statusCode: 400,
        message: 'Неверные данные',
        error: 'Bad Request',
      },
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getAssignments(id)).toEqual(before);
  });
});
