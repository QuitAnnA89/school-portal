import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  parent_students,
  type Role,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  enrollAlongsideHomeroomAssignment,
  lockTable,
  login,
  rejectTableWrites,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const logins = {
  student: 'orlov.m',
  manual: '2manual..a.',
  deleted: 'belov.p',
  gap: 'belov.p2',
  third: 'belov.p3',
  race: 'voronov.i',
  assignmentRace: 'borisova.race',
  afterRace: 'voronov.i2',
  denied: 'denied.users.create',
  invalid: 'invalid.users.create',
  mixedDeputy: 'mixed.deputy.users.create',
  mixedDirector: 'mixed.director.users.create',
};
const emails = {
  parent: 'users-create-new-parent@school.test',
  teacher: 'users-create-new-teacher@school.test',
  denied: 'users-create-denied@school.test',
  invalid: 'users-create-invalid@school.test',
  malformed: 'users-create-invalid@',
};

const suggestPath = '/users/students/suggest-login';
const studentsPath = '/users/students';
const adultsPath = '/users/adults';
const password = 'example-password';
const classId = randomUUID();
const januaryClassId = randomUUID();
const draftClassId = randomUUID();
const closedClassId = randomUUID();
const missingClassId = '00000000-0000-4000-8000-000000000000';
const admission = { classId, startDate: '2027-01-15' };
const validationName = { name: 'Елена', lastName: 'Борисова' };
const studentForm = {
  ...validationName,
  ...admission,
  password,
  login: logins.invalid,
};
const adultForm = {
  ...validationName,
  password,
  email: emails.invalid,
  role: 'parent',
};

describe('Создание пользователей (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let yearIds: number[];

  const post = (path: string, body: object, role?: Role) => {
    const pending = request(app.getHttpServer()).post(path).send(body);
    return role
      ? pending.set('Authorization', `Bearer ${actors[role].accessToken}`)
      : pending;
  };

  const getAccounts = (...values: string[]) =>
    db
      .select({
        id: users.id,
        name: users.name,
        role: users_roles.role,
        passwordIsTemporary: users.password_is_temporary,
      })
      .from(users)
      .leftJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(or(inArray(users.login, values), inArray(users.email, values)));

  const getPeriods = (filter?: SQL) =>
    db
      .select({
        id: class_students.id,
        classId: class_students.class_id,
        studentId: class_students.student_id,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
      })
      .from(class_students)
      .where(filter)
      .orderBy(class_students.start_date, class_students.id);

  const getCreationState = () =>
    Promise.all([db.$count(users), db.$count(users_roles), getPeriods()]);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, 'users-create');

    const [closed, current, draft] = await db
      .insert(academic_years)
      .values([
        { start_year: 2025, status: 'closed' },
        { start_year: 2026, status: 'current' },
        { start_year: 2027, status: 'draft' },
      ])
      .returning({ id: academic_years.id });
    yearIds = [closed.id, current.id, draft.id];
    await db.insert(classes).values([
      { id: classId, academic_year_id: current.id, class_number: 1 },
      { id: januaryClassId, academic_year_id: current.id, class_number: 2 },
      { id: draftClassId, academic_year_id: draft.id, class_number: 1 },
      { id: closedClassId, academic_year_id: closed.id, class_number: 1 },
    ]);
  });

  afterAll(async () => {
    try {
      const classIds = [classId, januaryClassId, draftClassId, closedClassId];
      await db
        .delete(class_students)
        .where(inArray(class_students.class_id, classIds));
      await db.delete(classes).where(inArray(classes.id, classIds));
      await db
        .delete(academic_years)
        .where(inArray(academic_years.id, yearIds));
      const accounts = await getAccounts(
        ...Object.values(logins),
        ...Object.values(emails),
      );
      const accountIds = accounts.map(({ id }) => id);
      await db
        .delete(parent_students)
        .where(inArray(parent_students.student_id, accountIds));
      await deleteUsersByIds(db, accountIds);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('подбирает логин, создаёт ученика без родителя с зачислением с 15 января и открывает его профиль после входа', async () => {
    const studentName = { name: ' Михаил ', lastName: ' Орлов ' };
    const password = ' Ab12!z ';
    const { startDate } = admission;
    const roster = (date: string) =>
      request(app.getHttpServer())
        .get(`/classes/${januaryClassId}/students`)
        .query({ date })
        .set('Authorization', `Bearer ${actors.deputy.accessToken}`);

    await post(suggestPath, studentName, 'deputy').expect(200, {
      login: logins.student,
    });
    await roster(startDate).expect(200, []);

    const created = await post(
      studentsPath,
      {
        ...studentName,
        login: logins.student,
        password,
        classId: januaryClassId,
        startDate,
      },
      'deputy',
    )
      .expect('Content-Type', /json/)
      .expect(201);
    expect(created.get('Set-Cookie')).toBeUndefined();

    const students = await getAccounts(logins.student);
    expect(students).toEqual([
      {
        id: expect.any(String),
        name: 'Михаил',
        role: 'student',
        passwordIsTemporary: true,
      },
    ]);
    const [{ id: studentId }] = students;
    const profile = {
      id: studentId,
      email: null,
      login: logins.student,
      name: 'Михаил',
      middleName: null,
      lastName: 'Орлов',
      roles: ['student'],
    };
    const body: unknown = created.body;
    expect(body).toEqual(profile);

    const periods = await getPeriods(eq(class_students.student_id, studentId));
    expect(periods).toEqual([
      {
        id: expect.any(String),
        classId: januaryClassId,
        studentId,
        startDate,
        endDate: null,
      },
    ]);
    const [{ id: periodId }] = periods;
    expect(
      await db
        .select({ parentId: parent_students.parent_id })
        .from(parent_students)
        .where(eq(parent_students.student_id, studentId)),
    ).toEqual([]);

    await roster('2027-01-14').expect(200, []);
    await roster(startDate).expect(200, [
      {
        id: periodId,
        studentId,
        name: profile.name,
        lastName: profile.lastName,
        middleName: profile.middleName,
        startDate,
        endDate: null,
      },
    ]);

    const { accessToken } = await login(app, logins.student, password);
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200, profile);
  });

  it.each([
    ['Яна', 'Жукова', 'zhukova.ya'],
    ['Артём', 'Соловьёв', 'solovev.a'],
    ['Кира', 'Волкова Петрова-Смирнова', 'volkovapetrovasmirnova.k'],
  ])(
    'подбирает логин для имени %s и фамилии %s',
    async (name, lastName, suggested) => {
      await post(suggestPath, { name, lastName }, 'director').expect(200, {
        login: suggested,
      });
    },
  );

  it('при невозможности подбора принимает введённый вручную логин', async () => {
    const name = { name: 'Ъ', lastName: 'Зайцев', middleName: null };
    await post(
      suggestPath,
      { name: name.name, lastName: name.lastName },
      'admin',
    ).expect(200, { login: null });

    const created = await post(
      studentsPath,
      { ...name, ...admission, password, login: logins.manual },
      'admin',
    ).expect(201);
    const accounts = await getAccounts(logins.manual);
    expect(accounts).toHaveLength(1);
    const body: unknown = created.body;
    expect(body).toEqual({
      id: accounts[0].id,
      ...name,
      email: null,
      login: logins.manual,
      roles: ['student'],
    });
  });

  it('предлагает первый свободный номер с учётом удалённой записи и без резерва', async () => {
    await db.insert(users).values(
      [logins.deleted, logins.third].map((login) => ({
        login,
        name: 'Павел',
        last_name: 'Белов',
        password_hash: 'hash',
        deleted_at: login === logins.deleted ? new Date() : null,
      })),
    );

    for (let attempt = 0; attempt < 2; attempt++) {
      await post(
        suggestPath,
        { name: 'Пётр', lastName: 'Белов' },
        'deputy',
      ).expect(200, { login: logins.gap });
    }
    expect(await getAccounts(logins.gap)).toEqual([]);
  });

  it('создаёт учителя с нормализованным email и пятью рабочими днями', async () => {
    const created = await post(
      adultsPath,
      {
        email: ` ${emails.teacher.toUpperCase()} `,
        name: ' Мария ',
        lastName: ' Иванова ',
        middleName: ' Ивановна ',
        role: 'teacher',
        password: 'a'.repeat(64),
      },
      'director',
    ).expect(201);
    expect(created.get('Set-Cookie')).toBeUndefined();
    const accounts = await getAccounts(emails.teacher);
    expect(accounts).toEqual([
      {
        id: expect.any(String),
        name: 'Мария',
        role: 'teacher',
        passwordIsTemporary: true,
      },
    ]);
    const [{ id }] = accounts;
    const body: unknown = created.body;
    expect(body).toEqual({
      id,
      email: emails.teacher,
      login: null,
      name: 'Мария',
      lastName: 'Иванова',
      middleName: 'Ивановна',
      roles: ['teacher'],
    });
    const days = await db
      .select({ weekday: teacher_working_days.weekday })
      .from(teacher_working_days)
      .where(eq(teacher_working_days.teacher_id, id))
      .orderBy(teacher_working_days.weekday);
    expect(days.map(({ weekday }) => weekday)).toEqual([
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
    ]);
  });

  it('создаёт родителя и сохраняет его профиль и пароль при конфликте email', async () => {
    const parent = {
      email: emails.parent,
      name: 'Ирина',
      lastName: 'Орлова',
      password,
      role: 'parent',
    };
    const created = await post(adultsPath, parent, 'admin').expect(201);
    expect(created.get('Set-Cookie')).toBeUndefined();
    const before = await getAccounts(emails.parent);
    expect(before).toEqual([
      {
        id: expect.any(String),
        name: 'Ирина',
        role: 'parent',
        passwordIsTemporary: true,
      },
    ]);
    const profile = {
      id: before[0].id,
      email: emails.parent,
      login: null,
      name: 'Ирина',
      lastName: 'Орлова',
      middleName: null,
      roles: ['parent'],
    };
    const body: unknown = created.body;
    expect(body).toEqual(profile);

    const conflict = await post(
      adultsPath,
      {
        ...parent,
        email: ` ${emails.parent.toUpperCase()} `,
        name: 'Анна',
        role: 'teacher',
        password: 'other-password',
      },
      'admin',
    ).expect(409, {
      statusCode: 409,
      message: 'Пользователь с таким email уже существует',
      error: 'Conflict',
    });
    expect(conflict.get('Set-Cookie')).toBeUndefined();
    expect(await getAccounts(emails.parent)).toEqual(before);

    const { accessToken } = await login(app, emails.parent, password);
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200, profile);
  });

  it('для всех трёх маршрутов требует входа и разрешённой роли', async () => {
    const before = await getCreationState();
    const name = { name: 'Ольга', lastName: 'Петрова' };
    const attempts = [
      [suggestPath, name],
      [studentsPath, { ...name, ...admission, password, login: logins.denied }],
      [adultsPath, { ...name, password, email: emails.denied, role: 'parent' }],
    ] as const;
    for (const [path, body] of attempts) {
      const unauthorized = await post(path, body).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      const forbidden = await post(path, body, 'teacher').expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
      expect(unauthorized.get('Set-Cookie')).toBeUndefined();
      expect(forbidden.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getCreationState()).toEqual(before);
  });

  it.each([
    [
      'пустое имя при подборе',
      suggestPath,
      { ...validationName, name: '   ' },
      ['name should not be empty'],
    ],
    [
      'число вместо имени',
      studentsPath,
      { ...studentForm, name: 42 },
      ['name must be a string'],
    ],
    [
      'пустое отчество',
      studentsPath,
      { ...studentForm, middleName: '   ' },
      ['middleName should not be empty'],
    ],
    [
      'пустой логин',
      studentsPath,
      { ...studentForm, login: '' },
      ['login must match /^[a-z0-9.]+$/ regular expression'],
    ],
    [
      'заглавные буквы в логине',
      studentsPath,
      { ...studentForm, login: logins.invalid.toUpperCase() },
      ['login must match /^[a-z0-9.]+$/ regular expression'],
    ],
    [
      'пароль из 7 символов',
      studentsPath,
      { ...studentForm, password: 'a'.repeat(7) },
      ['password must be longer than or equal to 8 characters'],
    ],
    [
      'отсутствующий класс',
      studentsPath,
      { ...studentForm, classId: undefined },
      ['classId must be a UUID'],
    ],
    [
      'отсутствующую дату зачисления',
      studentsPath,
      { ...studentForm, startDate: undefined },
      [
        String.raw`startDate must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
        'startDate must be a string',
      ],
    ],
    [
      'пустые поля зачисления',
      studentsPath,
      { ...studentForm, classId: null, startDate: null },
      [
        'classId must be a UUID',
        String.raw`startDate must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
        'startDate must be a string',
      ],
    ],
    [
      'неверный формат класса и даты',
      studentsPath,
      { ...studentForm, classId: 'class', startDate: '2027-01-15T00:00:00Z' },
      [
        'classId must be a UUID',
        String.raw`startDate must match /^\d{4}-\d{2}-\d{2}$/ regular expression`,
      ],
    ],
    [
      'поля родителя и учебного года',
      studentsPath,
      { ...studentForm, parentId: 'parent', academicYearId: 1 },
      [
        'property parentId should not exist',
        'property academicYearId should not exist',
      ],
    ],
    [
      'пароль из 65 символов',
      adultsPath,
      { ...adultForm, password: 'a'.repeat(65) },
      ['password must be shorter than or equal to 64 characters'],
    ],
    [
      'некорректный email',
      adultsPath,
      { ...adultForm, email: emails.malformed },
      ['email must be an email'],
    ],
    [
      'роль администратора',
      adultsPath,
      { ...adultForm, role: 'admin' },
      ['role must be one of the following values: parent, teacher'],
    ],
    [
      'поле с массивом ролей',
      adultsPath,
      { ...adultForm, roles: ['admin'] },
      ['property roles should not exist'],
    ],
  ] as const)(
    'отклоняет %s без создания учётной записи',
    async (_label, path, body, messages) => {
      const before = await getCreationState();
      const denied = await post(path, body, 'deputy').expect(400, {
        statusCode: 400,
        message: [...messages],
        error: 'Bad Request',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
      expect(await getCreationState()).toEqual(before);
    },
  );

  it('запрещает администратору набор в черновик и архив до проверки границ года', async () => {
    const before = await getCreationState();
    for (const target of [draftClassId, closedClassId]) {
      await post(
        studentsPath,
        { ...studentForm, classId: target },
        'admin',
      ).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getCreationState()).toEqual(before);
  });

  it.each([
    ['deputy', logins.mixedDeputy],
    ['director', logins.mixedDirector],
  ] as const)(
    'разрешает набор в черновик администратору с ролью %s',
    async (role, login) => {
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
      await post(
        studentsPath,
        { ...studentForm, login, classId: draftClassId, startDate },
        role,
      ).expect(201);
      const accounts = await getAccounts(login);
      expect(accounts).toEqual([
        {
          id: expect.any(String),
          name: studentForm.name,
          role: 'student',
          passwordIsTemporary: true,
        },
      ]);
      const [{ id: studentId }] = accounts;
      expect(
        await getPeriods(eq(class_students.student_id, studentId)),
      ).toEqual([
        {
          id: expect.any(String),
          classId: draftClassId,
          studentId,
          startDate,
          endDate: null,
        },
      ]);
    },
  );

  it.each([
    [
      'класс отсутствует',
      { classId: missingClassId },
      404,
      'Класс не найден',
      'Not Found',
    ],
    [
      'год закрыт',
      { classId: closedClassId, startDate: '2025-09-01' },
      409,
      'Нельзя зачислять учеников в закрытом учебном году',
      'Conflict',
    ],
    [
      'дата не существует',
      { startDate: '2027-02-29' },
      400,
      'Указана несуществующая календарная дата',
      'Bad Request',
    ],
    [
      'дата раньше начала года',
      { startDate: '2026-08-31' },
      400,
      'Дата должна входить в границы учебного года',
      'Bad Request',
    ],
    [
      'дата позже конца года',
      { startDate: '2027-09-01' },
      400,
      'Дата должна входить в границы учебного года',
      'Bad Request',
    ],
  ] as const)(
    'отклоняет создание ученика, если %s',
    async (_label, fields, status, message, error) => {
      const before = await getCreationState();
      await post(studentsPath, { ...studentForm, ...fields }, 'deputy').expect(
        status,
        {
          statusCode: status,
          message,
          error,
        },
      );
      expect(await getCreationState()).toEqual(before);
    },
  );

  it('отклоняет лишний constructor при создании ученика', async () => {
    const before = await getCreationState();
    await post(studentsPath, { ...studentForm, constructor: 'extra' }, 'deputy')
      .expect('Content-Type', /json/)
      .expect(400, {
        statusCode: 400,
        message: ['property constructor should not exist'],
        error: 'Bad Request',
      });
    expect(await getCreationState()).toEqual(before);
  });

  it('сохраняет назначение руководителя и создание ученика при одновременных запросах одного завуча', async () => {
    const input = {
      ...studentForm,
      classId: januaryClassId,
      login: logins.assignmentRace,
    };
    onTestFinished(async () => {
      const accounts = await getAccounts(input.login);
      const ids = accounts.map(({ id }) => id);
      await db
        .delete(class_students)
        .where(inArray(class_students.student_id, ids));
      await deleteUsersByIds(db, ids);
    });
    const created = await enrollAlongsideHomeroomAssignment(
      app,
      db,
      actors,
      { id: januaryClassId, academicYearId: yearIds[1], classNumber: 2 },
      post(studentsPath, input, 'deputy'),
    );
    const accounts = await getAccounts(input.login);
    expect(accounts).toEqual([
      {
        id: expect.any(String),
        name: input.name,
        role: 'student',
        passwordIsTemporary: true,
      },
    ]);
    const [{ id: studentId }] = accounts;
    const body: unknown = created.body;
    expect(body).toEqual({
      id: studentId,
      email: null,
      login: input.login,
      name: input.name,
      lastName: input.lastName,
      middleName: null,
      roles: ['student'],
    });
    expect(await getPeriods(eq(class_students.student_id, studentId))).toEqual([
      {
        id: expect.any(String),
        classId: input.classId,
        studentId,
        startDate: input.startDate,
        endDate: null,
      },
    ]);
  }, 10_000);

  it('откатывает аккаунт и роль при ошибке вставки периода в PostgreSQL', async () => {
    const before = await getCreationState();
    await rejectTableWrites(
      db,
      class_students,
      'reject_student_creation_period',
      sql`${class_students.class_id} = ${classId}`,
    );
    const denied = await post(studentsPath, studentForm, 'deputy').expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getCreationState()).toEqual(before);
  });

  it('при двух запросах на один логин создаёт одного ученика с одной ролью и одним периодом победителя', async () => {
    const attempts = ['Илья', 'Иван'].map((name, index) => ({
      ...admission,
      startDate: index === 0 ? admission.startDate : '2027-02-01',
      name,
      lastName: 'Воронов',
      login: logins.race,
      password,
    }));
    const responses = await runWithLock(db, lockTable(users), [
      post(studentsPath, attempts[0], 'admin'),
      post(studentsPath, attempts[1], 'deputy'),
    ]);
    expect(responses.map(({ status }) => status).sort((a, b) => a - b)).toEqual(
      [201, 409],
    );
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    const conflict: unknown = responses.find(
      ({ status }) => status === 409,
    )?.body;
    expect(conflict).toEqual({
      statusCode: 409,
      message: 'Пользователь с таким логином уже существует',
      error: 'Conflict',
    });

    const winner = responses.findIndex(({ status }) => status === 201);
    const accounts = await getAccounts(logins.race);
    const { name, lastName } = attempts[winner];
    expect(accounts).toEqual([
      {
        id: expect.any(String),
        name,
        role: 'student',
        passwordIsTemporary: true,
      },
    ]);
    const [{ id: studentId }] = accounts;
    const body: unknown = responses[winner].body;
    expect(body).toEqual({
      id: studentId,
      email: null,
      login: logins.race,
      name,
      lastName,
      middleName: null,
      roles: ['student'],
    });
    expect(await getPeriods(eq(class_students.student_id, studentId))).toEqual([
      {
        id: expect.any(String),
        classId,
        studentId,
        startDate: attempts[winner].startDate,
        endDate: null,
      },
    ]);
    await post(suggestPath, { name, lastName }, 'deputy').expect(200, {
      login: logins.afterRace,
    });
  }, 10_000);
});
