import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  account_blocks,
  academic_years,
  class_students,
  classes,
  type NewClassStudent,
  type NewUser,
  parent_students,
  type Role,
  sessions,
  users,
  users_roles,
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
  enrollAlongsideHomeroomAssignment,
  runInLockQueue,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const missingUuid = '00000000-0000-4000-8000-000000000000';
const admissionDate = '2027-01-15';
const waitingStudentLogin = 'class.students.waiting';

describe('Состав класса (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let yearIds: number[];
  let currentYearId: number;
  const classId = randomUUID();
  const otherClassId = randomUUID();
  const thirdClassId = randomUUID();
  const draftClassId = randomUUID();
  const otherDraftClassId = randomUUID();
  const closedClassId = randomUUID();
  let septemberStudentId: string;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const path = (id: string) => `/classes/${id}/students`;
  const authorize = (pending: Test, role: Role | null) =>
    role === null
      ? pending
      : pending.set('Authorization', `Bearer ${actors[role].accessToken}`);
  const roster = (
    id: string,
    query: object | string,
    role: Role | null = 'director',
  ) => authorize(http().get(path(id)).query(query), role);
  const enroll = (id: string, body: object, role: Role | null = 'deputy') =>
    authorize(http().post(path(id)).send(body), role);
  const correctEnrollment = (
    sourceClassId: string,
    enrollmentId: string,
    body: object,
    role: Role | null = 'deputy',
  ) => {
    const url = `${path(sourceClassId)}/${enrollmentId}`;
    return authorize(http().patch(url).send(body), role);
  };
  const createStudent = (id: string, role: Role = 'deputy') =>
    authorize(
      http().post('/users/students').send({
        name: 'Ирина',
        lastName: 'Волкова',
        login: waitingStudentLogin,
        password: 'example-password',
        classId: id,
        startDate: admissionDate,
      }),
      role,
    );
  const getWaitingAccounts = () =>
    db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.login, waitingStudentLogin));
  const admission = (startDate = admissionDate) => ({
    studentId: actors.student.id,
    startDate,
  });
  const correction = (targetClassId: string = otherClassId) => ({
    targetClassId,
    expectedYearStatus: 'current',
  });
  const bothRoutes = (id: string, role?: Role | null, date = admissionDate) => [
    roster(id, { date }, role),
    enroll(id, admission(date), role),
  ];

  const getPeriods = (...ids: string[]) =>
    db
      .select({
        id: class_students.id,
        classId: class_students.class_id,
        studentId: class_students.student_id,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
      })
      .from(class_students)
      .where(inArray(class_students.class_id, ids))
      .orderBy(class_students.start_date, class_students.id);

  const getStudentState = (studentId: string) =>
    Promise.all([
      db.select().from(users).where(eq(users.id, studentId)),
      db.select().from(users_roles).where(eq(users_roles.user_id, studentId)),
      db
        .select()
        .from(parent_students)
        .where(eq(parent_students.student_id, studentId)),
      db
        .select()
        .from(sessions)
        .where(eq(sessions.user_id, studentId))
        .orderBy(sessions.id),
    ]);

  const cleanPeriods = (...ids: string[]) =>
    db.delete(class_students).where(inArray(class_students.class_id, ids));

  const cleanPeriodsAfterTest = (...ids: string[]) => {
    onTestFinished(async () => {
      await cleanPeriods(...ids);
    });
  };

  const seedPeriods = (...rows: NewClassStudent[]) =>
    db.insert(class_students).values(rows).returning({ id: class_students.id });

  const seedOpenPeriod = async (studentId = actors.student.id) => {
    const [{ id: enrollmentId }] = await seedPeriods({
      class_id: classId,
      student_id: studentId,
      start_date: admissionDate,
    });
    return enrollmentId;
  };

  const seedUser = async (
    label: string,
    fields: Partial<NewUser> = {},
    roles: Role[] = ['student'],
  ) => {
    const user = await app.get(UsersRepository).createWithRoles(
      {
        login: `class.students.${label}`,
        password_hash: 'hash',
        name: 'Иван',
        last_name: 'Яковлев',
        ...fields,
      },
      roles,
    );
    extraUserIds.push(user.id);
    return user.id;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, 'class-students');

    const [closed, current, draft] = await db
      .insert(academic_years)
      .values([
        { start_year: 2025, status: 'closed' },
        { start_year: 2026, status: 'current' },
        { start_year: 2027, status: 'draft' },
      ])
      .returning({ id: academic_years.id });
    yearIds = [closed.id, current.id, draft.id];
    currentYearId = current.id;

    await db.insert(classes).values([
      { id: classId, academic_year_id: current.id, class_number: 2 },
      { id: otherClassId, academic_year_id: current.id, class_number: 3 },
      { id: thirdClassId, academic_year_id: current.id, class_number: 4 },
      { id: draftClassId, academic_year_id: draft.id, class_number: 2 },
      { id: otherDraftClassId, academic_year_id: draft.id, class_number: 3 },
      { id: closedClassId, academic_year_id: closed.id, class_number: 2 },
    ]);
    septemberStudentId = await seedUser('september', { middle_name: 'Ильич' });
  });

  afterAll(async () => {
    try {
      const classIds = [
        classId,
        otherClassId,
        thirdClassId,
        draftClassId,
        otherDraftClassId,
        closedClassId,
      ];
      await cleanPeriods(...classIds);
      await db.delete(classes).where(inArray(classes.id, classIds));
      await db
        .delete(academic_years)
        .where(inArray(academic_years.id, yearIds));
      await db
        .delete(parent_students)
        .where(
          inArray(parent_students.student_id, [
            actors.student.id,
            ...extraUserIds,
          ]),
        );
      const waitingAccounts = await getWaitingAccounts();
      await deleteUsersByIds(db, [
        ...extraUserIds,
        ...waitingAccounts.map(({ id }) => id),
      ]);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('зачисляет новичка без родителя во второй класс с 15 января до конца учебного года', async () => {
    cleanPeriodsAfterTest(classId);
    await roster(classId, { date: '2027-01-14' }).expect(200, []);
    const [septemberPeriod] = await seedPeriods({
      class_id: classId,
      student_id: septemberStudentId,
      start_date: '2026-09-01',
    });

    const studentId = actors.student.id;
    const startDate = admissionDate;
    const before = await getStudentState(studentId);
    const [, , parentLinks] = before;
    expect(parentLinks).toEqual([]);

    const created = await enroll(classId, { studentId, startDate })
      .expect('Content-Type', /json/)
      .expect(201);

    const periods = await getPeriods(classId);
    const admitted = { classId, studentId, startDate, endDate: null };
    expect(periods).toEqual([
      {
        id: septemberPeriod.id,
        classId,
        studentId: septemberStudentId,
        startDate: '2026-09-01',
        endDate: null,
      },
      { id: expect.any(String), ...admitted },
    ]);
    const [, newPeriod] = periods;
    const body: unknown = created.body;
    expect(body).toEqual({ id: newPeriod.id, ...admitted });
    expect(await getStudentState(studentId)).toEqual(before);

    const continuingStudent = {
      id: septemberPeriod.id,
      studentId: septemberStudentId,
      name: 'Иван',
      lastName: 'Яковлев',
      middleName: 'Ильич',
      startDate: '2026-09-01',
      endDate: null,
    };
    const newcomer = {
      id: newPeriod.id,
      studentId,
      name: 'Максим',
      lastName: 'Сидоров',
      middleName: null,
      startDate,
      endDate: null,
    };
    await roster(classId, { date: '2027-01-14' }).expect(200, [
      continuingStudent,
    ]);
    for (const date of ['2027-01-15', '2027-08-31']) {
      await roster(classId, { date }).expect(200, [
        newcomer,
        continuingStudent,
      ]);
    }
  });

  it('исправляет класс с первого дня обучения и сохраняет период, историю и семью', async () => {
    cleanPeriodsAfterTest(classId, otherClassId, closedClassId);
    const { studentId, startDate } = admission();
    const id = randomUUID();
    const periodTimestamp = new Date('2026-09-01T00:00:00Z');
    await db.insert(parent_students).values({
      parent_id: actors.parent.id,
      student_id: studentId,
    });
    onTestFinished(async () => {
      await db
        .delete(parent_students)
        .where(eq(parent_students.student_id, studentId));
    });
    await seedPeriods(
      {
        class_id: closedClassId,
        student_id: studentId,
        start_date: '2025-09-01',
        end_date: '2026-08-31',
      },
      {
        id,
        class_id: otherClassId,
        student_id: studentId,
        start_date: startDate,
        created_at: periodTimestamp,
        updated_at: periodTimestamp,
      },
    );
    const getStudentPeriods = () =>
      db
        .select()
        .from(class_students)
        .where(eq(class_students.student_id, studentId))
        .orderBy(class_students.start_date);
    const [archived, current] = await getStudentPeriods();
    const studentBefore = await getStudentState(studentId);
    const period = { id, studentId, startDate, endDate: null };
    const rosterEntry = {
      ...period,
      name: 'Максим',
      lastName: 'Сидоров',
      middleName: null,
    };
    const query = { date: startDate };
    await roster(otherClassId, query, 'deputy').expect(200, [rosterEntry]);
    await roster(classId, query, 'deputy').expect(200, []);

    await correctEnrollment(otherClassId, id, correction(classId))
      .expect('Content-Type', /json/)
      .expect(200, { ...period, classId });

    await roster(otherClassId, query, 'deputy').expect(200, []);
    await roster(classId, query, 'deputy').expect(200, [rosterEntry]);
    await roster(classId, { date: '2027-01-14' }, 'deputy').expect(200, []);
    const periods = await getStudentPeriods();
    expect(periods).toEqual([
      archived,
      { ...current, class_id: classId, updated_at: expect.any(Date) },
    ]);
    expect(periods[1].updated_at).not.toEqual(current.updated_at);
    expect(await getStudentState(studentId)).toEqual(studentBefore);
  });

  it('требует входа для чтения, зачисления и исправления', async () => {
    for (const pending of [
      ...bothRoutes(classId, null),
      correctEnrollment(classId, missingUuid, correction(), null),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    expect(await getPeriods(classId)).toEqual([]);
  });

  it.each(['teacher', 'parent', 'student'] as const)(
    'запрещает чтение, зачисление и исправление пользователю с ролью %s',
    async (role) => {
      for (const pending of [
        ...bothRoutes(classId, role),
        correctEnrollment(classId, missingUuid, correction(), role),
      ]) {
        await pending.expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
      expect(await getPeriods(classId)).toEqual([]);
    },
  );

  it('разрешает администратору зачисление только в текущий год, сохраняя запрет на чтение состава', async () => {
    cleanPeriodsAfterTest(classId, otherClassId, draftClassId, closedClassId);
    const before = await getPeriods(classId, draftClassId, closedClassId);
    for (const pending of [
      roster(classId, { date: admissionDate }, 'admin'),
      enroll(draftClassId, admission(), 'admin'),
      enroll(closedClassId, admission(), 'admin'),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getPeriods(classId, draftClassId, closedClassId)).toEqual(
      before,
    );

    const startDate = '2027-08-31';
    const created = await enroll(classId, admission(startDate), 'admin').expect(
      201,
    );
    const body: unknown = created.body;
    expect(body).toEqual({
      id: expect.any(String),
      classId,
      ...admission(startDate),
      endDate: null,
    });
    const [period] = await getPeriods(classId);
    await correctEnrollment(classId, period.id, correction(), 'admin').expect(
      403,
      { statusCode: 403, message: 'Forbidden resource', error: 'Forbidden' },
    );
    expect(
      await getPeriods(classId, otherClassId, draftClassId, closedClassId),
    ).toEqual([body]);
  });

  it.each(['deputy', 'director'] as const)(
    'разрешает чтение, зачисление и исправление в черновике администратору с ролью %s',
    async (role) => {
      cleanPeriodsAfterTest(draftClassId, otherDraftClassId);
      const userId = actors[role].id;
      await db.insert(users_roles).values({ user_id: userId, role: 'admin' });
      onTestFinished(async () => {
        await db
          .delete(users_roles)
          .where(
            and(eq(users_roles.user_id, userId), eq(users_roles.role, 'admin')),
          );
      });

      const startDate = '2027-09-01';
      await roster(draftClassId, { date: startDate }, role).expect(200, []);
      const created = await enroll(
        draftClassId,
        admission(startDate),
        role,
      ).expect(201);
      const [period] = await getPeriods(draftClassId);
      const body: unknown = created.body;
      expect(body).toEqual({
        id: expect.any(String),
        classId: draftClassId,
        ...admission(startDate),
        endDate: null,
      });
      expect(period).toEqual(body);
      const corrected = { ...period, classId: otherDraftClassId };
      await correctEnrollment(
        draftClassId.toUpperCase(),
        period.id.toUpperCase(),
        {
          targetClassId: otherDraftClassId.toUpperCase(),
          expectedYearStatus: 'draft',
        },
        role,
      ).expect(200, corrected);
      expect(await getPeriods(draftClassId, otherDraftClassId)).toEqual([
        corrected,
      ]);
    },
  );

  it('проверяет UUID и обязательные поля исправления до записи', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const id = await seedOpenPeriod();
    const before = await getPeriods(classId, otherClassId);
    const body = correction();
    for (const [source, enrollmentId] of [
      ['invalid', id],
      [classId, 'invalid'],
    ]) {
      await correctEnrollment(source, enrollmentId, body).expect(400, {
        statusCode: 400,
        message: 'Validation failed (uuid is expected)',
        error: 'Bad Request',
      });
    }
    for (const invalidTarget of [undefined, null, 'invalid']) {
      await correctEnrollment(classId, id, {
        ...body,
        targetClassId: invalidTarget,
      }).expect(400, {
        statusCode: 400,
        message: ['targetClassId must be a UUID'],
        error: 'Bad Request',
      });
    }
    for (const invalidStatus of [undefined, null, 'closed']) {
      await correctEnrollment(classId, id, {
        ...body,
        expectedYearStatus: invalidStatus,
      }).expect(400, {
        statusCode: 400,
        message: [
          'expectedYearStatus must be one of the following values: current, draft',
        ],
        error: 'Bad Request',
      });
    }
    expect(await getPeriods(classId, otherClassId)).toEqual(before);
  });

  it.each([
    [
      'лишние поля',
      { ...correction(), startDate: admissionDate, extra: true },
      [
        'property startDate should not exist',
        'property extra should not exist',
      ],
    ],
    [
      'лишний ключ constructor',
      { ...correction(), constructor: 'extra' },
      ['property constructor should not exist'],
    ],
    [
      'массив вместо объекта',
      [correction()],
      'Тело запроса должно быть объектом',
    ],
  ])(
    'отклоняет %s в теле исправления до записи',
    async (_label, body, message) => {
      cleanPeriodsAfterTest(classId, otherClassId);
      const id = await seedOpenPeriod();
      const before = await getPeriods(classId, otherClassId);
      await correctEnrollment(classId, id, body).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
      expect(await getPeriods(classId, otherClassId)).toEqual(before);
    },
  );

  it('сохраняет зачисление, если класс или период отсутствует либо выбран неподходящий класс', async () => {
    cleanPeriodsAfterTest(classId, otherClassId, draftClassId);
    const id = await seedOpenPeriod();
    const before = await getPeriods(classId, otherClassId, draftClassId);
    for (const pending of [
      correctEnrollment(missingUuid, id, correction()),
      correctEnrollment(classId, id, correction(missingUuid)),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Класс не найден',
        error: 'Not Found',
      });
    }
    await correctEnrollment(classId, missingUuid, correction()).expect(404, {
      statusCode: 404,
      message: 'Зачисление не найдено',
      error: 'Not Found',
    });
    await correctEnrollment(
      classId,
      id,
      correction(classId.toUpperCase()),
    ).expect(400, {
      statusCode: 400,
      message: 'Выберите другой класс',
      error: 'Bad Request',
    });
    await correctEnrollment(classId, id, correction(draftClassId)).expect(400, {
      statusCode: 400,
      message: 'Классы должны относиться к одному учебному году',
      error: 'Bad Request',
    });
    expect(await getPeriods(classId, otherClassId, draftClassId)).toEqual(
      before,
    );
  });

  it('не исправляет завершённый период в текущем году', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const [{ id }] = await seedPeriods({
      class_id: classId,
      student_id: actors.student.id,
      start_date: '2026-09-01',
      end_date: '2027-01-14',
    });
    const before = await getPeriods(classId, otherClassId);
    await correctEnrollment(classId, id, correction()).expect(409, {
      statusCode: 409,
      message: 'Зачисление изменилось. Обновите состав класса',
      error: 'Conflict',
    });
    expect(await getPeriods(classId, otherClassId)).toEqual(before);
  });

  it('исправляет зачисление ученика с заблокированным входом и сохраняет блокировку', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const { studentId, startDate } = admission();
    const id = await seedOpenPeriod();
    const [block] = await db
      .insert(account_blocks)
      .values({
        user_id: studentId,
        blocked_by: actors.director.id,
      })
      .returning();
    onTestFinished(async () => {
      await db
        .delete(account_blocks)
        .where(eq(account_blocks.user_id, studentId));
    });
    const corrected = {
      id,
      classId: otherClassId,
      studentId,
      startDate,
      endDate: null,
    };
    await correctEnrollment(classId, id, correction(), 'director').expect(
      200,
      corrected,
    );
    expect(await getPeriods(classId, otherClassId)).toEqual([corrected]);
    expect(
      await db
        .select()
        .from(account_blocks)
        .where(eq(account_blocks.user_id, studentId)),
    ).toEqual([block]);
  });

  it.each([
    [
      'неверный UUID',
      'invalid',
      400,
      'Validation failed (uuid is expected)',
      'Bad Request',
    ],
    ['отсутствующий класс', missingUuid, 404, 'Класс не найден', 'Not Found'],
  ] as const)(
    'отклоняет запросы, если в пути %s',
    async (_label, id, status, message, error) => {
      for (const pending of bothRoutes(id)) {
        await pending.expect(status, { statusCode: status, message, error });
      }
      expect(await getPeriods(classId)).toEqual([]);
    },
  );

  it.each([
    [
      'отсутствующую дату',
      {},
      [
        String.raw`date must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
        'date must be a string',
      ],
    ],
    [
      'дату со временем',
      { date: '2027-01-15T00:00:00Z' },
      [String.raw`date must match /^\d{4}-\d{2}-\d{2}$/ regular expression`],
    ],
    [
      'повторную дату',
      'date=2027-01-14&date=2027-01-15',
      [
        String.raw`date must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
        'date must be a string',
      ],
    ],
    [
      'лишний параметр',
      { date: admissionDate, extra: true },
      ['property extra should not exist'],
    ],
    [
      'служебный ключ до преобразования параметров',
      { date: admissionDate, constructor: 'extra' },
      ['property constructor should not exist'],
    ],
  ] as const)(
    'отклоняет %s в запросе состава',
    async (_label, query, message) => {
      await roster(classId, query).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    },
  );

  it.each([
    [
      'неверный studentId',
      { studentId: 'invalid' },
      ['studentId must be a UUID'],
    ],
    [
      'null вместо studentId',
      { studentId: null },
      ['studentId must be a UUID'],
    ],
    [
      'массив вместо studentId',
      { studentId: [missingUuid, missingUuid] },
      ['studentId must be a UUID'],
    ],
    [
      'null вместо даты',
      { startDate: null },
      [
        String.raw`startDate must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
        'startDate must be a string',
      ],
    ],
    [
      'дату с неверным форматом',
      { startDate: '15.01.2027' },
      [
        String.raw`startDate must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
      ],
    ],
    ['лишнее поле', { extra: true }, ['property extra should not exist']],
  ] as const)(
    'отклоняет %s в теле зачисления',
    async (_label, fields, message) => {
      await enroll(classId, { ...admission(), ...fields }).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
      expect(await getPeriods(classId)).toEqual([]);
    },
  );

  it.each([
    ['2027-02-29', 'Указана несуществующая календарная дата'],
    ['2026-08-31', 'Дата должна входить в границы учебного года'],
    ['2027-09-01', 'Дата должна входить в границы учебного года'],
  ])('отклоняет дату %s на обоих маршрутах', async (date, message) => {
    for (const pending of bothRoutes(classId, undefined, date)) {
      await pending.expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    }
    expect(await getPeriods(classId)).toEqual([]);
  });

  it.each([
    ['отсутствует', (): string => missingUuid],
    ['отключена', () => seedUser('deleted', { deleted_at: new Date() })],
    [
      'без логина',
      () =>
        seedUser('email', {
          login: null,
          email: 'class-students-email@school.test',
        }),
    ],
    ['без роли ученика', () => seedUser('parent', {}, ['parent'])],
    [
      'с дополнительной ролью',
      () => seedUser('mixed', {}, ['student', 'parent']),
    ],
  ] as const)(
    'отклоняет запись состава, если учётная запись %s',
    async (_label, candidate) => {
      const studentId = await candidate();
      await enroll(classId, {
        studentId,
        startDate: admissionDate,
      }).expect(404, {
        statusCode: 404,
        message: 'Ученик не найден',
        error: 'Not Found',
      });
      expect(await getPeriods(classId)).toEqual([]);
      if (studentId !== missingUuid) {
        cleanPeriodsAfterTest(classId, otherClassId);
        const id = await seedOpenPeriod(studentId);
        const before = await getPeriods(classId, otherClassId);
        await correctEnrollment(classId, id, correction()).expect(404, {
          statusCode: 404,
          message: 'Ученик не найден',
          error: 'Not Found',
        });
        expect(await getPeriods(classId, otherClassId)).toEqual(before);
      }
    },
  );

  it('показывает в архиве период отключённого ученика и запрещает зачисление в закрытый год', async () => {
    cleanPeriodsAfterTest(closedClassId);
    const studentId = await seedUser('history', { middle_name: 'Ильич' });
    const startDate = '2025-09-01';
    const endDate = '2026-01-14';
    const [{ id }] = await seedPeriods({
      class_id: closedClassId,
      student_id: studentId,
      start_date: startDate,
      end_date: endDate,
    });
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, studentId));
    const before = await getPeriods(closedClassId);

    const archivedStudent = {
      id,
      studentId,
      name: 'Иван',
      lastName: 'Яковлев',
      middleName: 'Ильич',
      startDate,
      endDate,
    };
    for (const date of [startDate, endDate]) {
      await roster(closedClassId, { date }).expect(200, [archivedStudent]);
    }
    await roster(closedClassId, { date: '2026-01-15' }).expect(200, []);
    await enroll(closedClassId, { studentId: missingUuid, startDate }).expect(
      409,
      {
        statusCode: 409,
        message: 'Нельзя зачислять учеников в закрытом учебном году',
        error: 'Conflict',
      },
    );
    await correctEnrollment(closedClassId, id, correction()).expect(409, {
      statusCode: 409,
      message: 'Учебный год закрыт',
      error: 'Conflict',
    });
    expect(await getPeriods(closedClassId)).toEqual(before);
  });

  it('сортирует состав по ФИО без учёта регистра, пустому отчеству и ID ученика', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const names = [
      { lastName: 'Иванов', name: 'Андрей', middleName: 'Ильич' },
      { lastName: 'иванов', name: 'андрей', middleName: 'ильич' },
      { lastName: 'Иванов', name: 'Андрей', middleName: 'Петрович' },
      { lastName: 'Иванов', name: 'Андрей', middleName: null },
      { lastName: 'Иванов', name: 'Борис', middleName: null },
      { lastName: 'Яковлев', name: 'Андрей', middleName: null },
    ];
    const entries = [];
    for (const [index, profile] of names.entries()) {
      const studentId = await seedUser(`sort.${index}`, {
        id: `00000000-0000-4000-8000-00000000001${names.length - index}`,
        last_name: profile.lastName,
        name: profile.name,
        middle_name: profile.middleName,
      });
      entries.push({ ...profile, studentId });
    }
    const identicalNames = entries
      .slice(0, 2)
      .sort((a, b) => a.studentId.localeCompare(b.studentId));
    const startDate = '2026-09-01';
    const expected = [...identicalNames, ...entries.slice(2)].map(
      (student, index) => ({
        ...student,
        id: `00000000-0000-4000-8000-00000000000${names.length - index}`,
        startDate,
        endDate: null,
      }),
    );
    await seedPeriods(
      ...expected.toReversed().map((entry) => ({
        id: entry.id,
        class_id: classId,
        student_id: entry.studentId,
        start_date: startDate,
      })),
      {
        class_id: otherClassId,
        student_id: actors.student.id,
        start_date: startDate,
      },
    );

    await roster(classId, { date: startDate }).expect(200, expected);
  });

  const period = (
    classId: string,
    startDate: string,
    endDate: string | null = null,
  ) => ({
    class_id: classId,
    start_date: startDate,
    end_date: endDate,
  });

  const seedPreviousPeriod = async (
    previous: ReturnType<typeof period>,
    nextClass: string,
  ) => {
    cleanPeriodsAfterTest(previous.class_id, nextClass);
    await seedPeriods({ ...previous, student_id: actors.student.id });
    return getPeriods(previous.class_id, nextClass);
  };

  it.each([
    [
      'возвращение в тот же класс на следующий день',
      period(classId, '2026-09-01', '2027-01-14'),
      classId,
      admissionDate,
    ],
    [
      'приём после закрытого года с открытым периодом',
      period(closedClassId, '2025-09-01'),
      classId,
      '2027-08-31',
    ],
    [
      'набор в черновик после завершённого периода',
      period(classId, '2026-09-01', '2027-01-14'),
      draftClassId,
      '2027-09-01',
    ],
  ] as const)(
    'разрешает %s и сохраняет предыдущий период',
    async (_label, previous, nextClass, startDate) => {
      const before = await seedPreviousPeriod(previous, nextClass);
      const created = await enroll(nextClass, admission(startDate)).expect(201);
      const body: unknown = created.body;
      expect(body).toEqual({
        id: expect.any(String),
        classId: nextClass,
        ...admission(startDate),
        endDate: null,
      });
      expect(await getPeriods(previous.class_id, nextClass)).toEqual([
        ...before,
        body,
      ]);
    },
  );

  it.each([
    [
      'открытый период в том же классе',
      period(classId, '2026-09-01'),
      classId,
      admissionDate,
    ],
    [
      'последний день в другом классе',
      period(otherClassId, '2026-09-01', admissionDate),
      classId,
      admissionDate,
    ],
    [
      'будущий период в другом классе',
      period(otherClassId, '2027-02-01', '2027-02-28'),
      classId,
      admissionDate,
    ],
    [
      'приём в черновик при открытом периоде текущего года',
      period(classId, '2026-09-01'),
      draftClassId,
      '2027-09-01',
    ],
    [
      'приём в текущий год при открытом периоде в черновике',
      period(draftClassId, '2027-09-01'),
      classId,
      '2026-09-01',
    ],
  ] as const)(
    'отклоняет повторное зачисление (%s)',
    async (_label, previous, nextClass, startDate) => {
      const before = await seedPreviousPeriod(previous, nextClass);
      await enroll(nextClass, admission(startDate)).expect(409, {
        statusCode: 409,
        message: 'Ученик уже зачислен в класс',
        error: 'Conflict',
      });
      expect(await getPeriods(previous.class_id, nextClass)).toEqual(before);
    },
  );

  it('проверяет даты, уникальность и внешние ключи периода при прямой записи', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const studentId = await seedUser('constraints');
    const row = {
      class_id: classId,
      student_id: studentId,
      start_date: admissionDate,
      end_date: admissionDate,
    };
    await seedPeriods(row);
    const before = await getPeriods(classId, otherClassId);

    await expect(
      seedPeriods({ ...row, start_date: '2027-01-16' }),
    ).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'class_students_end_after_start' },
    });
    await expect(
      seedPeriods({ ...row, class_id: otherClassId }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'class_students_student_id_start_date_unique',
      },
    });
    for (const [invalid, constraint] of [
      [
        { class_id: missingUuid, student_id: studentId },
        'class_students_class_id_classes_id_fk',
      ],
      [
        { class_id: classId, student_id: missingUuid },
        'class_students_student_id_users_id_fk',
      ],
    ] as const) {
      await expect(
        seedPeriods({ ...invalid, start_date: '2027-01-16' }),
      ).rejects.toMatchObject({
        cause: { code: '23503', constraint },
      });
    }
    await expect(
      db.transaction(async (tx) => {
        await tx.delete(classes).where(eq(classes.id, classId));
        throw new Error('Удалён класс с периодом обучения');
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23503',
        constraint: 'class_students_class_id_classes_id_fk',
      },
    });
    await expect(
      db.transaction(async (tx) => {
        await tx.delete(users_roles).where(eq(users_roles.user_id, studentId));
        await tx.delete(users).where(eq(users.id, studentId));
        throw new Error('Удалён ученик с периодом обучения');
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23503',
        constraint: 'class_students_student_id_users_id_fk',
      },
    });
    expect(await getPeriods(classId, otherClassId)).toEqual(before);
  });

  it('при двух одновременных зачислениях с разными датами сохраняет только первое', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const studentId = actors.student.id;
    const [created, conflict] = await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, studentId))
          .for('update'),
      [
        enroll(classId, admission(), 'deputy')
          .expect('Content-Type', /json/)
          .expect(201),
        enroll(otherClassId, admission('2027-02-01'), 'director')
          .expect('Content-Type', /json/)
          .expect(409, {
            statusCode: 409,
            message: 'Ученик уже зачислен в класс',
            error: 'Conflict',
          }),
      ],
    );
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(conflict.get('Set-Cookie')).toBeUndefined();
    const body: unknown = created.body;
    expect(body).toEqual({
      id: expect.any(String),
      classId,
      studentId,
      startDate: admissionDate,
      endDate: null,
    });
    expect(await getPeriods(classId, otherClassId)).toEqual([body]);
  }, 10_000);

  it('сохраняет назначение руководителя и зачисление при одновременных запросах одного завуча', async () => {
    cleanPeriodsAfterTest(classId);
    const enrolled = await enrollAlongsideHomeroomAssignment(
      app,
      db,
      actors,
      { id: classId, academicYearId: currentYearId, classNumber: 2 },
      enroll(classId, admission(), 'deputy'),
    );
    const body: unknown = enrolled.body;
    expect(body).toEqual({
      id: expect.any(String),
      classId,
      ...admission(),
      endDate: null,
    });
    expect(await getPeriods(classId)).toEqual([body]);
  }, 10_000);

  it('сохраняет первое из двух исправлений одного периода в разные классы', async () => {
    cleanPeriodsAfterTest(classId, otherClassId, thirdClassId);
    const id = await seedOpenPeriod();
    const { studentId, startDate } = admission();
    const corrected = {
      id,
      classId: otherClassId,
      studentId,
      startDate,
      endDate: null,
    };
    await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, studentId))
          .for('update'),
      [
        correctEnrollment(classId, id, correction())
          .expect('Content-Type', /json/)
          .expect(200, corrected),
        correctEnrollment(classId, id, correction(thirdClassId), 'director')
          .expect('Content-Type', /json/)
          .expect(409, {
            statusCode: 409,
            message: 'Зачисление изменилось. Обновите состав класса',
            error: 'Conflict',
          }),
      ],
    );
    expect(await getPeriods(classId, otherClassId, thirdClassId)).toEqual([
      corrected,
    ]);
  }, 10_000);

  it('отказывает в зачислении и исправлении, если завуч потерял роль во время ожидания записи', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const [{ id }] = await seedPeriods({
      class_id: classId,
      student_id: septemberStudentId,
      start_date: admissionDate,
    });
    const before = await getPeriods(classId, otherClassId);
    const userId = actors.deputy.id;
    const deputyRole = and(
      eq(users_roles.user_id, userId),
      eq(users_roles.role, 'deputy'),
    );
    onTestFinished(async () => {
      await db
        .insert(users_roles)
        .values({ user_id: userId, role: 'deputy' })
        .onConflictDoNothing();
    });

    const [enrolled, created, corrected] = await runWithLock(
      db,
      async (tx) => {
        // Guard проходит до коммита, а запись ждёт блокировку аккаунта.
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        await tx.delete(users_roles).where(deputyRole);
      },
      [
        enroll(classId, admission()),
        createStudent(otherClassId),
        correctEnrollment(classId, id, correction()),
      ],
    );
    for (const response of [enrolled, created, corrected]) {
      const body: unknown = response.body;
      expect(response.status).toBe(403);
      expect(body).toEqual({
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(enrolled.get('Set-Cookie')).toBeUndefined();
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(
      await db
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(deputyRole),
    ).toEqual([]);
    for (const pending of [
      enroll(classId, admission()),
      createStudent(otherClassId),
    ]) {
      const denied = await pending.expect('Content-Type', /json/).expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getPeriods(classId, otherClassId)).toEqual(before);
    expect(await getWaitingAccounts()).toEqual([]);
  }, 10_000);

  it('отклоняет оба ожидающих POST, если год закрыт до записи', async () => {
    cleanPeriodsAfterTest(classId, otherClassId);
    const year = eq(academic_years.id, currentYearId);
    onTestFinished(async () => {
      await db.update(academic_years).set({ status: 'current' }).where(year);
    });

    const responses = await runWithLock(
      db,
      (tx) => tx.update(academic_years).set({ status: 'closed' }).where(year),
      [
        enroll(classId, admission(), 'deputy'),
        createStudent(otherClassId, 'director'),
      ],
    );
    for (const response of responses) {
      const body: unknown = response.body;
      expect(response.status).toBe(409);
      expect(body).toEqual({
        statusCode: 409,
        message: 'Нельзя зачислять учеников в закрытом учебном году',
        error: 'Conflict',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(
      await db
        .select({ status: academic_years.status })
        .from(academic_years)
        .where(year),
    ).toEqual([{ status: 'closed' }]);
    expect(await getPeriods(classId, otherClassId)).toEqual([]);
    expect(await getWaitingAccounts()).toEqual([]);
  }, 10_000);
});
