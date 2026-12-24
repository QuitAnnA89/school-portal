import { hashPassword } from '@/common/security/index.js';
import { TeacherWorkingDaysService } from '@/features/teacher-working-days/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type NewUser,
  type Role,
  teacher_working_days,
  users,
  users_roles,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockTable,
  lockUsers,
  login,
  rejectTableWrites,
  runAfterLoginBlock,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const path = '/teacher-working-days';
const defaults: Weekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
];
const password = 'password';
const email = (label: string) => `teacher-working-days-${label}@school.test`;

describe('Рабочие дни учителей (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let testUsers: TestUsers;
  let passwordHash: string;

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${testUsers[role].accessToken}`;
  const authorize = (pending: Test, bearer?: string) =>
    bearer === undefined ? pending : pending.set('Authorization', bearer);
  const get = (bearer?: string) => authorize(http().get(path), bearer);
  const getMe = (bearer?: string) =>
    authorize(http().get(`${path}/me`), bearer);
  const replace = (teacherId: string, body: object, bearer?: string) =>
    authorize(http().put(`${path}/${teacherId}`), bearer).send(body);
  const getStoredWeekdays = async (teacherId: string) => {
    const rows = await db
      .select({ weekday: teacher_working_days.weekday })
      .from(teacher_working_days)
      .where(eq(teacher_working_days.teacher_id, teacherId))
      .orderBy(teacher_working_days.weekday);
    return rows.map(({ weekday }) => weekday);
  };

  const newUser = (label: string): NewUser => ({
    email: email(label),
    password_hash: passwordHash,
    last_name: 'Яковлева',
    name: 'Вера',
  });
  const createUser = async (
    label: string,
    roles: Role[] = ['teacher'],
    fields: Partial<NewUser> = {},
  ) => {
    const data = { ...newUser(label), ...fields };
    const { id } = await app.get(UsersRepository).createWithRoles(data, roles);
    onTestFinished(() => deleteUsersByIds(db, [id]));
    return {
      teacherId: id,
      lastName: data.last_name,
      name: data.name,
      middleName: data.middle_name ?? null,
    };
  };
  const sharedTeacher = () => ({
    teacherId: testUsers.teacher.id,
    lastName: 'Иванова',
    name: 'Анна',
    middleName: 'Сергеевна',
    weekdays: defaults,
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    testUsers = await createTestUsers(app, 'teacher-working-days');
    passwordHash = await hashPassword(password);
  });

  afterAll(async () => {
    await deleteTestUsers(db, testUsers);
    await app.close();
  });

  it('задаёт пять дней новому учителю, заменяет их и оставляет учителя в списке после очистки', async () => {
    const teacher = await createUser('replace', ['parent', 'teacher']);
    const { teacherId } = teacher;
    const { accessToken } = await login(app, email('replace'), password);
    const otherIds = Object.values(testUsers)
      .filter(({ id }) => id !== testUsers.teacher.id)
      .map(({ id }) => id);
    expect(await getStoredWeekdays(teacherId)).toEqual(defaults);
    expect(
      await db
        .select({ teacherId: teacher_working_days.teacher_id })
        .from(teacher_working_days)
        .where(inArray(teacher_working_days.teacher_id, otherIds)),
    ).toEqual([]);
    await get(auth('deputy')).expect(200, [
      sharedTeacher(),
      { ...teacher, weekdays: defaults },
    ]);

    const tuesday = and(
      eq(teacher_working_days.teacher_id, teacherId),
      eq(teacher_working_days.weekday, 'tuesday'),
    );
    const createdAt = new Date('2000-01-01T00:00:00.000Z');
    await db
      .update(teacher_working_days)
      .set({ created_at: createdAt })
      .where(tuesday);

    const reduced = { ...teacher, weekdays: ['tuesday', 'thursday'] };
    await replace(
      teacherId,
      { weekdays: ['thursday', 'tuesday'] },
      auth('deputy'),
    ).expect(200, reduced);
    await getMe(`Bearer ${accessToken}`).expect(200, reduced);
    expect(await getStoredWeekdays(teacherId)).toEqual(reduced.weekdays);

    await replace(
      teacherId,
      { weekdays: reduced.weekdays },
      auth('deputy'),
    ).expect(200, reduced);
    expect(
      await db
        .select({ createdAt: teacher_working_days.created_at })
        .from(teacher_working_days)
        .where(tuesday),
    ).toEqual([{ createdAt }]);

    const cleared = { ...teacher, weekdays: [] };
    await replace(teacherId, { weekdays: [] }, auth('deputy')).expect(
      200,
      cleared,
    );
    await get(auth('deputy')).expect(200, [sharedTeacher(), cleared]);
    expect(await getStoredWeekdays(teacherId)).toEqual([]);
  });

  it('требует JWT на каждом маршруте', async () => {
    const { id } = testUsers.teacher;
    for (const pending of [get(), getMe(), replace(id, { weekdays: [] })]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    expect(await getStoredWeekdays(id)).toEqual(defaults);
  });

  it('проверяет роли управления графиками и просмотра своего графика', async () => {
    const { id } = testUsers.teacher;
    for (const pending of [
      get(auth('teacher')),
      replace(id, { weekdays: [] }, auth('teacher')),
      getMe(auth('deputy')),
      get(auth('admin')),
      replace(id, { weekdays: [] }, auth('admin')),
      getMe(auth('admin')),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getStoredWeekdays(id)).toEqual(defaults);
  });

  it('разрешает администратору с ролью завуча читать список и менять график', async () => {
    await createUser('admin-deputy', ['admin', 'deputy']);
    const teacher = await createUser('managed');
    const { accessToken } = await login(app, email('admin-deputy'), password);

    await get(`Bearer ${accessToken}`).expect(200, [
      sharedTeacher(),
      { ...teacher, weekdays: defaults },
    ]);
    await replace(
      teacher.teacherId,
      { weekdays: ['friday'] },
      `Bearer ${accessToken}`,
    ).expect(200, {
      ...teacher,
      weekdays: ['friday'],
    });
  });

  it('возвращает только активных учителей в порядке фамилии, имени, отчества и ID', async () => {
    const namesake = { last_name: 'Иванова', name: 'Вера' };
    const withoutMiddleName = await createUser(
      'no-middle-name',
      ['teacher'],
      namesake,
    );
    const fullName = { ...namesake, middle_name: 'Андреевна' };
    const higherId = await createUser('high-id', ['teacher'], {
      ...fullName,
      id: '00000000-0000-4000-8000-000000000022',
    });
    const lowerId = await createUser('low-id', ['teacher'], {
      ...fullName,
      id: '00000000-0000-4000-8000-000000000011',
    });
    const first = await createUser('first', ['teacher'], {
      last_name: 'Абрамова',
      name: 'Яна',
    });
    await createUser('deleted-in-list', ['teacher'], {
      deleted_at: new Date(),
    });

    await get(auth('director')).expect(200, [
      { ...first, weekdays: defaults },
      sharedTeacher(),
      ...[lowerId, higherId, withoutMiddleName].map((teacher) => ({
        ...teacher,
        weekdays: defaults,
      })),
    ]);
  });

  it('возвращает пустой список, когда активных учителей нет', async () => {
    const filter = eq(users.id, testUsers.teacher.id);
    await db.update(users).set({ deleted_at: new Date() }).where(filter);
    onTestFinished(async () => {
      await db.update(users).set({ deleted_at: null }).where(filter);
    });
    await get(auth('deputy')).expect(200, []);
  });

  it('отклоняет неверный UUID и тело PUT, сохраняя исходные дни', async () => {
    const { id } = testUsers.teacher;
    await replace(
      'invalid-uuid',
      { weekdays: ['monday'] },
      auth('deputy'),
    ).expect(400, {
      statusCode: 400,
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
    });
    for (const body of [
      {},
      { weekdays: null },
      { weekdays: 'monday' },
      { weekdays: ['unknown'] },
      { weekdays: ['monday', 'monday'] },
      { weekdays: ['saturday'] },
      { weekdays: ['sunday'] },
      { weekdays: [], extra: true },
    ]) {
      await replace(id, body, auth('deputy')).expect(400);
      expect(await getStoredWeekdays(id)).toEqual(defaults);
    }
  });

  it('отказывает в замене для отсутствующего, удалённого и не имеющего роли учителя пользователя', async () => {
    const { teacherId: deletedId } = await createUser(
      'deleted-for-put',
      ['teacher'],
      { deleted_at: new Date() },
    );
    const missingId = randomUUID();
    const nonTeacherId = testUsers.parent.id;
    for (const id of [missingId, deletedId, nonTeacherId]) {
      await replace(id, { weekdays: ['monday'] }, auth('deputy')).expect(404, {
        statusCode: 404,
        message: 'Учитель не найден',
        error: 'Not Found',
      });
    }
    expect(await getStoredWeekdays(missingId)).toEqual([]);
    expect(await getStoredWeekdays(deletedId)).toEqual(defaults);
    expect(await getStoredWeekdays(nonTeacherId)).toEqual([]);
  });

  it('применяет CHECK, составной ключ и внешний ключ при прямой записи, удаляет дни каскадом', async () => {
    const { id: teacherId } = await app
      .get(UsersRepository)
      .createWithRoles(newUser('constraints'), ['teacher']);
    try {
      await expect(
        db
          .insert(teacher_working_days)
          .values({ teacher_id: teacherId, weekday: 'saturday' }),
      ).rejects.toMatchObject({
        cause: {
          code: '23514',
          constraint: 'teacher_working_days_weekday_school_days',
        },
      });
      await expect(
        db
          .insert(teacher_working_days)
          .values({ teacher_id: teacherId, weekday: 'monday' }),
      ).rejects.toMatchObject({
        cause: {
          code: '23505',
          constraint: 'teacher_working_days_teacher_id_weekday_pk',
        },
      });
      await expect(
        db
          .insert(teacher_working_days)
          .values({ teacher_id: randomUUID(), weekday: 'monday' }),
      ).rejects.toMatchObject({
        cause: {
          code: '23503',
          constraint: 'teacher_working_days_teacher_id_users_id_fk',
        },
      });
      expect(await getStoredWeekdays(teacherId)).toEqual(defaults);
    } finally {
      await deleteUsersByIds(db, [teacherId]);
    }
    expect(await getStoredWeekdays(teacherId)).toEqual([]);
  });

  it('откатывает замену графика и создание пользователя с ролями при сбое вставки дней', async () => {
    const { teacherId } = await createUser('rollback-replace');
    await db
      .delete(teacher_working_days)
      .where(
        and(
          eq(teacher_working_days.teacher_id, teacherId),
          eq(teacher_working_days.weekday, 'tuesday'),
        ),
      );
    const before = await getStoredWeekdays(teacherId);
    const newId = randomUUID();
    onTestFinished(() => deleteUsersByIds(db, [newId]));

    await rejectTableWrites(
      db,
      teacher_working_days,
      'teacher_working_days_test_reject_tuesday',
      eq(teacher_working_days.weekday, 'tuesday'),
    );

    await replace(teacherId, { weekdays: ['tuesday'] }, auth('deputy')).expect(
      400,
      {
        statusCode: 400,
        message: 'Неверные данные',
        error: 'Bad Request',
      },
    );
    expect(await getStoredWeekdays(teacherId)).toEqual(before);

    await expect(
      app
        .get(UsersRepository)
        .createWithRoles({ ...newUser('rollback-create'), id: newId }, [
          'parent',
          'teacher',
        ]),
    ).rejects.toMatchObject({
      cause: {
        code: '23514',
        constraint: 'teacher_working_days_test_reject_tuesday',
      },
    });
    expect(
      await db.select({ id: users.id }).from(users).where(eq(users.id, newId)),
    ).toEqual([]);
    expect(
      await db
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(eq(users_roles.user_id, newId)),
    ).toEqual([]);
    expect(await getStoredWeekdays(newId)).toEqual([]);
  });

  it('определяет рабочий день только для активного пользователя с ролью учителя и записью на этот день', async () => {
    const { teacherId } = await createUser('working-day');
    const { teacherId: deletedId } = await createUser(
      'deleted-for-working-day',
      ['teacher'],
      { deleted_at: new Date() },
    );
    const { teacherId: nonTeacherId } = await createUser(
      'without-teacher-role',
      ['parent'],
    );
    await db
      .insert(teacher_working_days)
      .values({ teacher_id: nonTeacherId, weekday: 'monday' });
    await db
      .delete(teacher_working_days)
      .where(
        and(
          eq(teacher_working_days.teacher_id, teacherId),
          eq(teacher_working_days.weekday, 'tuesday'),
        ),
      );

    const service = app.get(TeacherWorkingDaysService);
    expect(await service.isTeacherWorkingDay(teacherId, 'monday')).toBe(true);
    expect(await service.isTeacherWorkingDay(teacherId, 'tuesday')).toBe(false);
    expect(await service.isTeacherWorkingDay(deletedId, 'monday')).toBe(false);
    expect(await service.isTeacherWorkingDay(nonTeacherId, 'monday')).toBe(
      false,
    );
  });

  it('сохраняет рабочие дни, если во время ожидания записи завучу заблокировали вход', async () => {
    const { teacherId } = await createUser('blocked-editor');
    const before = await getStoredWeekdays(teacherId);
    const denied = await runAfterLoginBlock(
      db,
      lockUsers(teacherId),
      testUsers.deputy.id,
      testUsers.director.id,
      replace(teacherId, { weekdays: ['monday'] }, auth('deputy')).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getStoredWeekdays(teacherId)).toEqual(before);
  }, 10_000);

  it('при двух одновременных заменах отвечает каждым запрошенным графиком и сохраняет один целый набор', async () => {
    const teacher = await createUser('concurrent');
    const { teacherId } = teacher;
    const first = ['tuesday', 'thursday'];
    const second = ['monday', 'friday'];

    // Блокировка пропускает чтение в guard и задерживает оба FOR UPDATE.
    await runWithLock(db, lockTable(users), [
      replace(
        teacherId,
        { weekdays: ['thursday', 'tuesday'] },
        auth('deputy'),
      ).expect(200, { ...teacher, weekdays: first }),
      replace(teacherId, { weekdays: second }, auth('director')).expect(200, {
        ...teacher,
        weekdays: second,
      }),
    ]);
    expect([first, second]).toContainEqual(await getStoredWeekdays(teacherId));
  }, 10_000);
});
