import { hashPassword } from '@/common/security/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  academic_years,
  class_subjects,
  classes,
  deputy_appointments,
  parent_students,
  type Role,
  sessions,
  staff_dismissals,
  staff_rehires,
  subjects,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteUsersByIds,
  lockUsers,
  login,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const path = '/staff-dismissals';
const prefix = 'staff-rehires';
const password = 'password';
const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

describe('Повторный приём сотрудников (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  const employeeIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (url: string, body: object, actor: Role = 'director') =>
    http()
      .post(url)
      .auth(actors[actor].accessToken, { type: 'bearer' })
      .send(body);
  const list = (query: object, actor: Role = 'director') =>
    http()
      .get(path)
      .auth(actors[actor].accessToken, { type: 'bearer' })
      .query(query);
  const rehire = (
    id: string,
    roles: ('teacher' | 'deputy')[],
    actor: Role = 'director',
  ) => post(`${path}/${id}/rehire`, { roles }, actor);
  const getDismissals = (userId: string) =>
    db
      .select()
      .from(staff_dismissals)
      .where(eq(staff_dismissals.user_id, userId))
      .orderBy(desc(staff_dismissals.dismissed_at), desc(staff_dismissals.id));
  const getRehires = (userId: string) =>
    db.select().from(staff_rehires).where(eq(staff_rehires.user_id, userId));
  const getAppointments = (userId: string) =>
    db
      .select()
      .from(deputy_appointments)
      .where(eq(deputy_appointments.user_id, userId));
  const getRoles = (userId: string) =>
    db
      .select({
        role: users_roles.role,
        startDate: users_roles.start_date,
        endDate: users_roles.end_date,
      })
      .from(users_roles)
      .where(eq(users_roles.user_id, userId))
      .orderBy(users_roles.role);
  const getDays = async (userId: string) => {
    const days = await db
      .select({ weekday: teacher_working_days.weekday })
      .from(teacher_working_days)
      .where(eq(teacher_working_days.teacher_id, userId))
      .orderBy(teacher_working_days.weekday);
    return days.map(({ weekday }) => weekday);
  };
  const getWork = async (userId: string) => {
    const [roles, days, appointments, rehires] = await Promise.all([
      getRoles(userId),
      getDays(userId),
      getAppointments(userId),
      getRehires(userId),
    ]);
    return { roles, days, appointments, rehires };
  };
  const expectRecordedRehire = (
    records: (typeof staff_rehires.$inferSelect)[],
    { id: dismissalId, user_id: userId }: typeof staff_dismissals.$inferSelect,
    body: unknown,
    roles: ('teacher' | 'deputy')[],
  ) => {
    const rehiredBy = actors.director.id;
    expect(records).toEqual([
      {
        id: expect.any(String),
        dismissal_id: dismissalId,
        user_id: userId,
        rehired_by: rehiredBy,
        rehired_at: expect.any(Date),
        granted_teacher: roles.includes('teacher'),
        granted_deputy: roles.includes('deputy'),
      },
    ]);
    const [record] = records;
    expect(record.id).not.toBe(dismissalId);
    expect(body).toEqual({
      id: record.id,
      dismissalId,
      userId,
      rehiredBy,
      rehiredAt: record.rehired_at.toISOString(),
      grantedRoles: roles,
      roles,
    });
  };

  const seedEmployee = async (
    label: string,
    roles: Role[],
    lastName = 'Белова',
  ) => {
    const profile = {
      email: `${prefix}-${label}@school.test`,
      name: 'Ирина',
      lastName,
      middleName: null,
    };
    const data = {
      email: profile.email,
      name: profile.name,
      last_name: lastName,
      password_hash: passwordHash,
    };
    const { id } =
      roles.length === 0
        ? (await db.insert(users).values(data).returning({ id: users.id }))[0]
        : await app.get(UsersRepository).createWithRoles(data, roles);
    employeeIds.push(id);
    return { id, ...profile };
  };
  const seedDismissal = async (
    userId: string,
    dismissedAt = new Date('2020-02-01T10:00:00Z'),
    dismissedBy = actors.director.id,
  ) => {
    const [dismissal] = await db
      .insert(staff_dismissals)
      .values({
        user_id: userId,
        dismissed_by: dismissedBy,
        dismissed_at: dismissedAt,
        removed_teacher: true,
        removed_deputy: false,
      })
      .returning();
    return dismissal;
  };
  const dismiss = async (userId: string, homerooms: object[] = []) => {
    const preview = await post(`${path}/preview`, { userId }).expect(200);
    await post(path, {
      userId,
      previewToken: readPreviewToken(preview.body),
      homerooms,
      classSubjects: [],
    }).expect(201);
    const [dismissal] = await getDismissals(userId);
    return dismissal;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
  });

  afterAll(async () => {
    try {
      const ids = [
        ...employeeIds,
        ...Object.values(actors).map(({ id }) => id),
      ];
      await db.delete(staff_rehires).where(inArray(staff_rehires.user_id, ids));
      await db
        .delete(deputy_appointments)
        .where(inArray(deputy_appointments.user_id, ids));
      await db
        .delete(staff_dismissals)
        .where(inArray(staff_dismissals.user_id, ids));
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, ids));
      await db
        .delete(parent_students)
        .where(inArray(parent_students.parent_id, ids));
      await deleteUsersByIds(db, ids);
    } finally {
      await app.close();
    }
  });

  it('после увольнения принимает учителя на две должности и убирает его из списка уволенных', async () => {
    const userId = actors.teacher.id;
    const email = `${prefix}-teacher@school.test`;
    const directorId = actors.director.id;

    const [year] = await db
      .insert(academic_years)
      .values({ start_year: 2074, status: 'current' })
      .returning({ id: academic_years.id });
    onTestFinished(async () => {
      await db.delete(classes).where(eq(classes.academic_year_id, year.id));
      await db.delete(academic_years).where(eq(academic_years.id, year.id));
    });
    const [room] = await db
      .insert(classes)
      .values({
        academic_year_id: year.id,
        class_number: 4,
        homeroom_teacher_id: userId,
      })
      .returning({ id: classes.id });

    const dismissal = await dismiss(userId, [
      { classId: room.id, teacherId: null },
    ]);
    const dismissalId = dismissal.id;

    await list({ search: email }).expect(200, {
      items: [
        {
          id: dismissalId,
          user: {
            id: userId,
            email,
            name: 'Анна',
            lastName: 'Иванова',
            middleName: 'Сергеевна',
            roles: [],
          },
          dismissedAt: dismissal.dismissed_at.toISOString(),
          removedRoles: ['teacher'],
          loginBlocked: false,
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });

    await post(`/users/${userId}/roles`, { role: 'teacher' }).expect(409, {
      statusCode: 409,
      message: 'Для возвращения сотрудника оформите повторный приём',
      error: 'Conflict',
    });
    const accepted = await rehire(dismissalId, ['deputy', 'teacher'])
      .expect('Content-Type', /json/)
      .expect(201);
    expect(accepted.get('Set-Cookie')).toBeUndefined();
    const [{ roles, days, appointments, rehires }, rooms] = await Promise.all([
      getWork(userId),
      db
        .select({ teacherId: classes.homeroom_teacher_id })
        .from(classes)
        .where(eq(classes.id, room.id)),
    ]);
    expectRecordedRehire(rehires, dismissal, accepted.body, [
      'teacher',
      'deputy',
    ]);
    expect(roles).toEqual([
      { role: 'teacher', startDate: null, endDate: null },
      { role: 'deputy', startDate: null, endDate: null },
    ]);
    expect(days).toEqual(weekdays);
    expect(appointments).toEqual([
      {
        id: expect.any(String),
        actor_id: directorId,
        user_id: userId,
        previous_user_id: null,
        start_date: null,
        end_date: null,
        created_at: expect.any(Date),
      },
    ]);
    expect(rooms).toEqual([{ teacherId: null }]);
    expect(await getDismissals(userId)).toEqual([dismissal]);
    await list({ search: email }).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
  });

  it('меняет должности в двух циклах и сохраняет семью, архив и данные входа', async () => {
    const employee = await seedEmployee('cycle', ['teacher', 'parent']);
    const userId = employee.id;
    await db.insert(parent_students).values({
      parent_id: userId,
      student_id: actors.student.id,
    });
    const [closed] = await db
      .insert(academic_years)
      .values({ start_year: 2075, status: 'closed' })
      .returning();
    const [subject] = await db
      .insert(subjects)
      .values({ name: 'Предмет в архиве повторного приёма' })
      .returning();
    onTestFinished(async () => {
      await db
        .delete(class_subjects)
        .where(eq(class_subjects.subject_id, subject.id));
      await db.delete(classes).where(eq(classes.academic_year_id, closed.id));
      await db.delete(subjects).where(eq(subjects.id, subject.id));
      await db.delete(academic_years).where(eq(academic_years.id, closed.id));
    });
    const [archivedClass] = await db
      .insert(classes)
      .values({
        academic_year_id: closed.id,
        class_number: 4,
        homeroom_teacher_id: userId,
      })
      .returning();
    const [archivedAssignment] = await db
      .insert(class_subjects)
      .values({
        class_id: archivedClass.id,
        subject_id: subject.id,
        teacher_id: userId,
        lessons_per_week: 3,
      })
      .returning();

    const oldLogin = await login(app, employee.email, password);
    const first = await dismiss(userId);
    const readAccount = () =>
      Promise.all([
        db.select().from(users).where(eq(users.id, userId)),
        db.select().from(sessions).where(eq(sessions.user_id, userId)),
        db
          .select()
          .from(parent_students)
          .where(eq(parent_students.parent_id, userId)),
      ]);
    const accountBefore = await readAccount();
    const directorId = actors.director.id;
    await db.insert(users_roles).values({ user_id: directorId, role: 'admin' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, directorId),
            eq(users_roles.role, 'admin'),
          ),
        );
    });
    const firstRehire = await rehire(first.id, ['deputy']).expect(201);
    const firstBody: unknown = firstRehire.body;
    expect(firstBody).toMatchObject({
      dismissalId: first.id,
      userId,
      grantedRoles: ['deputy'],
      roles: ['deputy', 'parent'],
    });
    expect(await getDays(userId)).toEqual([]);
    expect(await readAccount()).toEqual(accountBefore);
    await http()
      .get('/users/me')
      .auth(oldLogin.accessToken, { type: 'bearer' })
      .expect(401);
    await http()
      .post('/auth/refresh')
      .set('Cookie', oldLogin.refreshCookie)
      .expect(401);
    const newLogin = await login(app, employee.email, password);
    await http()
      .get('/users/me')
      .auth(newLogin.accessToken, { type: 'bearer' })
      .expect(200, {
        ...employee,
        login: null,
        roles: ['deputy', 'parent'],
      });

    const second = await dismiss(userId);
    expect(second.id).not.toBe(first.id);
    await list({ search: employee.email }).expect(200, {
      items: [
        {
          id: second.id,
          user: { ...employee, roles: ['parent'] },
          dismissedAt: second.dismissed_at.toISOString(),
          removedRoles: ['deputy'],
          loginBlocked: false,
        },
      ],
      page: 1,
      limit: 20,
      total: 1,
    });
    await rehire(first.id, ['teacher']).expect(409, {
      statusCode: 409,
      message: 'Сотрудник уже принят на работу',
      error: 'Conflict',
    });
    const secondRehire = await rehire(second.id, ['teacher']).expect(201);
    const secondBody: unknown = secondRehire.body;
    expect(secondBody).toMatchObject({
      dismissalId: second.id,
      userId,
      grantedRoles: ['teacher'],
      roles: ['teacher', 'parent'],
    });
    const rehires = await getRehires(userId);
    expect(rehires).toHaveLength(2);
    expect(rehires).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dismissal_id: first.id,
          granted_teacher: false,
          granted_deputy: true,
        }),
        expect.objectContaining({
          dismissal_id: second.id,
          granted_teacher: true,
          granted_deputy: false,
        }),
      ]),
    );
    const [room] = await db
      .select()
      .from(classes)
      .where(eq(classes.id, archivedClass.id));
    const [assignment] = await db
      .select()
      .from(class_subjects)
      .where(eq(class_subjects.id, archivedAssignment.id));
    expect(room).toEqual(archivedClass);
    expect(assignment).toEqual(archivedAssignment);

    await post(
      '/deputies/preview',
      {
        userId,
        previousUserId: actors.deputy.id,
      },
      'admin',
    ).expect(200);
  });

  it('отбирает последнее открытое увольнение, ищет по ФИО и сохраняет порядок страниц', async () => {
    const first = await seedEmployee('list-a', [], 'Берёзова');
    const second = await seedEmployee('list-b', ['parent'], 'Березовская');
    const deleted = await seedEmployee('list-deleted', [], 'Березина');
    const pupil = await seedEmployee('list-student', ['student'], 'Березкина');
    await seedEmployee('list-without-dismissal', ['parent'], 'Березникова');
    const older = await seedDismissal(
      first.id,
      new Date('2020-01-01T10:00:00Z'),
    );
    const firstDismissal = await seedDismissal(first.id);
    const secondDismissal = await seedDismissal(second.id);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    const deletedDismissal = await seedDismissal(deleted.id);
    const pupilDismissal = await seedDismissal(pupil.id);
    const [block] = await db
      .insert(account_blocks)
      .values({
        user_id: second.id,
        blocked_by: actors.admin.id,
      })
      .returning();
    const search = '  берез  ир  ';
    for (const [page, person, dismissal, roles, loginBlocked] of [
      [1, first, firstDismissal, [], false],
      [2, second, secondDismissal, ['parent'], true],
    ] as const) {
      await list({ search, page, limit: 1 }).expect(200, {
        items: [
          {
            id: dismissal.id,
            user: { ...person, roles },
            dismissedAt: dismissal.dismissed_at.toISOString(),
            removedRoles: ['teacher'],
            loginBlocked,
          },
        ],
        total: 2,
        page,
        limit: 1,
      });
    }
    await list({ search, page: 3, limit: 1 }).expect(200, {
      items: [],
      total: 2,
      page: 3,
      limit: 1,
    });
    await rehire(older.id, ['teacher']).expect(409, {
      statusCode: 409,
      message: 'Сотрудник уже принят на работу',
      error: 'Conflict',
    });
    for (const id of [deletedDismissal.id, pupilDismissal.id, randomUUID()]) {
      await rehire(id, ['teacher']).expect(404, {
        statusCode: 404,
        message: 'Увольнение не найдено',
        error: 'Not Found',
      });
    }
    const workBefore = await getWork(second.id);
    await rehire(secondDismissal.id, ['teacher']).expect(409, {
      statusCode: 409,
      message: 'Сначала разблокируйте вход сотруднику',
      error: 'Conflict',
    });
    expect(await getWork(second.id)).toEqual(workBefore);
    expect(
      await db
        .select()
        .from(account_blocks)
        .where(eq(account_blocks.id, block.id)),
    ).toEqual([block]);
  });

  it('учитывает действующее, будущее и истёкшее временное назначение завуча', async () => {
    for (const [label, role, startDate, endDate] of [
      ['active', 'teacher', null, null],
      ['future', 'deputy', '2099-01-01', '2099-01-09'],
    ] as const) {
      const { id, email } = await seedEmployee(label, []);
      const dismissal = await seedDismissal(id);
      await db.insert(users_roles).values({
        user_id: id,
        role,
        start_date: startDate,
        end_date: endDate,
      });
      await rehire(dismissal.id, ['deputy']).expect(409, {
        statusCode: 409,
        message: 'Сотрудник уже принят на работу',
        error: 'Conflict',
      });
      await list({ search: email }).expect(200, {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
      });
      expect(await getRoles(id)).toEqual([{ role, startDate, endDate }]);
      expect(await getRehires(id)).toEqual([]);
    }

    const { id } = await seedEmployee('expired', ['teacher']);
    await db.insert(users_roles).values({
      user_id: id,
      role: 'deputy',
      start_date: '2020-01-01',
      end_date: '2020-01-09',
    });
    const dismissal = await dismiss(id);
    expect(await getRoles(id)).toEqual([
      { role: 'deputy', startDate: '2020-01-01', endDate: '2020-01-09' },
    ]);
    await rehire(dismissal.id, ['deputy']).expect(201);
    expect(await getRoles(id)).toEqual([
      { role: 'deputy', startDate: null, endDate: null },
    ]);
  });

  it('оставляет в истории увольнение, закрытое прежним временным назначением', async () => {
    const { id: userId, email } = await seedEmployee('legacy-appointment', []);
    const dismissal = await seedDismissal(userId);
    const term = { start_date: '2020-03-01', end_date: '2020-03-07' };
    await db
      .insert(users_roles)
      .values({ user_id: userId, role: 'deputy', ...term });
    const [legacy] = await db
      .insert(deputy_appointments)
      .values({
        actor_id: actors.director.id,
        user_id: userId,
        created_at: new Date('2020-02-02T10:00:00Z'),
        ...term,
      })
      .returning();
    await list({ search: email }).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    await rehire(dismissal.id, ['deputy']).expect(409, {
      statusCode: 409,
      message: 'Сотрудник уже принят на работу',
      error: 'Conflict',
    });
    const forecast = await post(
      '/deputies/preview',
      { userId },
      'admin',
    ).expect(200);
    await post(
      '/deputies',
      {
        userId,
        previewToken: readPreviewToken(forecast.body),
      },
      'admin',
    ).expect(201);
    expect(await getRoles(userId)).toEqual([
      { role: 'deputy', startDate: null, endDate: null },
    ]);
    expect(await getAppointments(userId)).toEqual(
      expect.arrayContaining([
        legacy,
        expect.objectContaining({
          actor_id: actors.admin.id,
          start_date: null,
          end_date: null,
        }),
      ]),
    );
    expect(await getRehires(userId)).toEqual([]);
  });

  it('проверяет UUID и строгие параметры списка', async () => {
    for (const [query, message] of [
      [{ role: 'teacher' }, 'property role should not exist'],
      [{ page: 0 }, 'page must not be less than 1'],
      [{ limit: 101 }, 'limit must not be greater than 100'],
      [{ search: ['вера', 'иванова'] }, 'search must be a string'],
    ] as const) {
      await list(query).expect(400, {
        statusCode: 400,
        message: [message],
        error: 'Bad Request',
      });
    }
    await rehire('no-uuid', ['teacher']).expect(400, {
      statusCode: 400,
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
    });
  });

  it.each([
    [
      { roles: 'teacher' },
      [
        "All roles's elements must be unique",
        'roles should not be empty',
        'roles must be an array',
      ],
    ],
    [{ roles: [] }, ['roles should not be empty']],
    [
      { roles: ['teacher', 'teacher'] },
      ["All roles's elements must be unique"],
    ],
    [
      { roles: ['parent'] },
      [
        'each value in roles must be one of the following values: teacher, deputy',
      ],
    ],
    [{ roles: ['teacher'], password }, ['property password should not exist']],
  ] as const)('отклоняет тело приёма %j', async (body, message) => {
    await post(`${path}/${randomUUID()}/rehire`, body).expect(400, {
      statusCode: 400,
      message,
      error: 'Bad Request',
    });
  });

  it('требует входа и роль директора даже у администратора-завуча, запрещает самоприём', async () => {
    const employee = await seedEmployee('forbidden', []);
    const dismissal = await seedDismissal(employee.id);
    const directorId = actors.director.id;
    const ownDismissal = await seedDismissal(
      directorId,
      undefined,
      actors.admin.id,
    );
    for (const request of [
      http().get(path),
      http()
        .post(`${path}/${dismissal.id}/rehire`)
        .send({ roles: ['teacher'] }),
    ]) {
      await request.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    const adminId = actors.admin.id;
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, adminId), eq(users_roles.role, 'deputy')),
        );
    });
    for (const combined of [false, true]) {
      if (combined) {
        await db
          .insert(users_roles)
          .values({ user_id: adminId, role: 'deputy' });
      }
      for (const request of [
        list({}, 'admin'),
        rehire(dismissal.id, ['teacher'], 'admin'),
      ]) {
        await request.expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
    }
    await rehire(ownDismissal.id.toUpperCase(), ['teacher']).expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    expect(await getWork(employee.id)).toEqual({
      roles: [],
      days: [],
      appointments: [],
      rehires: [],
    });
    expect(await getRehires(directorId)).toEqual([]);
  });

  it('отклоняет старые токены назначения завуча и выдачу учителя родителю до приёма', async () => {
    const { id: userId } = await seedEmployee('legacy-routes', [
      'teacher',
      'parent',
    ]);
    const temporary = {
      userId,
      startDate: '2099-03-01',
      endDate: '2099-03-07',
    };
    const attempts = [
      [{ userId }, 'director'],
      [temporary, 'admin'],
    ] as const;
    const confirmations = await Promise.all(
      attempts.map(async ([input, actor]) => ({
        actor,
        body: {
          ...input,
          previewToken: readPreviewToken(
            (await post('/deputies/preview', input, actor).expect(200)).body,
          ),
        },
      })),
    );
    const dismissal = await dismiss(userId);
    const before = await getWork(userId);
    for (const request of [
      post(`/users/${userId}/roles`, { role: 'teacher' }, 'deputy'),
      post('/deputies/preview', temporary, 'admin'),
      ...confirmations.map(({ body, actor }) => post('/deputies', body, actor)),
    ]) {
      await request.expect(409, {
        statusCode: 409,
        message: 'Для возвращения сотрудника оформите повторный приём',
        error: 'Conflict',
      });
    }
    expect(await getWork(userId)).toEqual(before);
    await rehire(dismissal.id, ['deputy']).expect(201);
    await post(`/users/${userId}/roles`, { role: 'teacher' }, 'deputy').expect(
      201,
    );
    expect((await getRoles(userId)).map(({ role }) => role)).toEqual([
      'teacher',
      'deputy',
      'parent',
    ]);
  });

  it('проверяет роль директора после ожидания блокировки', async () => {
    const { id } = await seedEmployee('revoked-actor', []);
    const dismissal = await seedDismissal(id);
    const directorRole = and(
      eq(users_roles.user_id, actors.director.id),
      eq(users_roles.role, 'director'),
    );
    const [storedRole] = await db
      .select()
      .from(users_roles)
      .where(directorRole);
    onTestFinished(async () => {
      await db.insert(users_roles).values(storedRole).onConflictDoNothing();
    });
    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await lockUsers(actors.director.id)(tx);
        await tx.delete(users_roles).where(directorRole);
      },
      [
        rehire(dismissal.id, ['teacher'])
          .expect('Content-Type', /json/)
          .expect(403, {
            statusCode: 403,
            message: 'Forbidden resource',
            error: 'Forbidden',
          }),
      ],
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getWork(id)).toEqual({
      roles: [],
      days: [],
      appointments: [],
      rehires: [],
    });
  }, 10_000);

  it('записывает только первый приём из двух одновременных запросов', async () => {
    const { id } = await seedEmployee('race', []);
    const dismissal = await seedDismissal(id);
    const [accepted, denied] = await runInLockQueue(db, lockUsers(id), [
      rehire(dismissal.id, ['teacher'])
        .expect('Content-Type', /json/)
        .expect(201),
      rehire(dismissal.id, ['deputy'])
        .expect('Content-Type', /json/)
        .expect(409, {
          statusCode: 409,
          message: 'Сотрудник уже принят на работу',
          error: 'Conflict',
        }),
    ]);
    expect(accepted.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    const { roles, days, appointments, rehires } = await getWork(id);
    expect(roles).toEqual([
      { role: 'teacher', startDate: null, endDate: null },
    ]);
    expect(days).toEqual(weekdays);
    expect(appointments).toEqual([]);
    expectRecordedRehire(rehires, dismissal, accepted.body, ['teacher']);
  }, 10_000);

  it('откатывает обе должности, график и назначение, если PostgreSQL отклоняет запись приёма', async () => {
    const { id, email } = await seedEmployee('rollback', ['parent']);
    const dismissal = await seedDismissal(id);
    const before = await getWork(id);
    const listed = await list({ search: email }).expect(200);
    const previousList: unknown = listed.body;
    await rejectTableWrites(
      db,
      staff_rehires,
      'staff_rehires_test_reject_history',
      eq(staff_rehires.user_id, id),
    );
    const denied = await rehire(dismissal.id, ['teacher', 'deputy']).expect(
      400,
      {
        statusCode: 400,
        message: 'Неверные данные',
        error: 'Bad Request',
      },
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getWork(id)).toEqual(before);
    expect(await getDismissals(id)).toEqual([dismissal]);
    const after = await list({ search: email }).expect(200);
    const currentList: unknown = after.body;
    expect(currentList).toEqual(previousList);
  });
});
