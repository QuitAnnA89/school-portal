import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type Role,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockTable,
  login,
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
  afterRace: 'voronov.i2',
  denied: 'denied.users.create',
  invalid: 'invalid.users.create',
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
const validationName = { name: 'Елена', lastName: 'Борисова' };
const studentForm = { ...validationName, password, login: logins.invalid };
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

  const post = (path: string, body: object, role?: Role) => {
    const pending = request(app.getHttpServer()).post(path).send(body);
    return role
      ? pending.set('Authorization', `Bearer ${actors[role].accessToken}`)
      : pending;
  };

  const getAccounts = (...values: string[]) =>
    db
      .select({ id: users.id, name: users.name, role: users_roles.role })
      .from(users)
      .leftJoin(users_roles, eq(users_roles.user_id, users.id))
      .where(or(inArray(users.login, values), inArray(users.email, values)));

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, 'users-create');
  });

  afterAll(async () => {
    const accounts = await getAccounts(
      ...Object.values(logins),
      ...Object.values(emails),
    );
    await deleteUsersByIds(
      db,
      accounts.map(({ id }) => id),
    );
    await deleteTestUsers(db, actors);
    await app.close();
  });

  it('подбирает логин, создаёт ученика без родителя и открывает его профиль после входа', async () => {
    const studentName = { name: ' Михаил ', lastName: ' Орлов ' };
    const password = ' Ab12!z ';

    await post(suggestPath, studentName, 'deputy').expect(200, {
      login: logins.student,
    });

    const created = await post(
      studentsPath,
      { ...studentName, login: logins.student, password },
      'deputy',
    ).expect(201);
    expect(created.get('Set-Cookie')).toBeUndefined();

    const students = await getAccounts(logins.student);
    expect(students).toEqual([
      { id: expect.any(String), name: 'Михаил', role: 'student' },
    ]);
    const profile = {
      id: students[0].id,
      email: null,
      login: logins.student,
      name: 'Михаил',
      middleName: null,
      lastName: 'Орлов',
      roles: ['student'],
    };
    const body: unknown = created.body;
    expect(body).toEqual(profile);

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
      { ...name, password, login: logins.manual },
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
      { id: expect.any(String), name: 'Мария', role: 'teacher' },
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
      { id: expect.any(String), name: 'Ирина', role: 'parent' },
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
    const name = { name: 'Ольга', lastName: 'Петрова' };
    const attempts = [
      [suggestPath, name],
      [studentsPath, { ...name, password, login: logins.denied }],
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
    expect(await getAccounts(logins.denied, emails.denied)).toEqual([]);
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
      'поля класса и родителя',
      studentsPath,
      { ...studentForm, classId: 'class', parentId: 'parent' },
      [
        'property classId should not exist',
        'property parentId should not exist',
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
      const denied = await post(path, body, 'deputy').expect(400, {
        statusCode: 400,
        message: [...messages],
        error: 'Bad Request',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
      expect(
        await getAccounts(logins.invalid, emails.invalid, emails.malformed),
      ).toEqual([]);
    },
  );

  it('при двух одновременных запросах на один логин создаёт одного ученика с одной ролью', async () => {
    const attempts = ['Илья', 'Иван'].map((name) => ({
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
      { id: expect.any(String), name, role: 'student' },
    ]);
    const body: unknown = responses[winner].body;
    expect(body).toEqual({
      id: accounts[0].id,
      email: null,
      login: logins.race,
      name,
      lastName,
      middleName: null,
      roles: ['student'],
    });
    await post(suggestPath, { name, lastName }, 'deputy').expect(200, {
      login: logins.afterRace,
    });
  }, 10_000);
});
