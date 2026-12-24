import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type NewUser,
  type Role,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  type TestUsers,
} from './utils/index.js';

type SeedUser = Omit<NewUser, 'password_hash'> & { roles?: Role[] };

describe('Список и поиск пользователей (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  const seededIds: string[] = [];

  const getUsers = (role?: Role, query: object = {}) => {
    const pending = request(app.getHttpServer()).get('/users').query(query);
    return role
      ? pending.set('Authorization', `Bearer ${actors[role].accessToken}`)
      : pending;
  };

  const seedUsers = async (...fixtures: SeedUser[]) => {
    const rows = fixtures.map(({ id = randomUUID(), roles, ...fields }) => ({
      id,
      roles,
      ...fields,
      password_hash: 'hash',
    }));
    await db
      .insert(users)
      .values(rows.map(({ roles: _roles, ...user }) => user));
    const ids = rows.map(({ id }) => id);
    onTestFinished(() => deleteUsersByIds(db, ids));

    const roleRows = rows.flatMap(({ id, roles = ['parent'] }) =>
      roles.map((role) => ({ user_id: id, role })),
    );
    await db.insert(users_roles).values(roleRows);
    return ids;
  };

  const expectPage = async (
    pending: Test,
    ids: readonly string[],
    { total = ids.length, page = 1, limit = 20 } = {},
  ) => {
    const response = await pending.expect(200);
    const body: unknown = response.body;
    expect(body).toEqual({
      items: ids.map((id) => expect.objectContaining({ id })),
      total,
      page,
      limit,
    });
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, 'users-search');

    await db.insert(users_roles).values({
      user_id: actors.teacher.id,
      role: 'parent',
    });
    const parent = await app.get(UsersRepository).createWithRoles(
      {
        email: 'users-search-ivanova-parent@school.test',
        password_hash: 'hash',
        name: 'Анна',
        last_name: 'Иванова',
      },
      ['parent'],
    );
    seededIds.push(parent.id);
  });

  afterAll(async () => {
    await deleteUsersByIds(db, seededIds);
    await deleteTestUsers(db, actors);
    await app.close();
  });

  it('находит по ФИО и роли учителя и возвращает его один раз со всеми ролями', async () => {
    await getUsers('deputy', {
      search: 'иванова ан',
      role: 'teacher',
      page: 1,
      limit: 10,
    }).expect(200, {
      items: [
        {
          id: actors.teacher.id,
          email: 'users-search-teacher@school.test',
          login: null,
          name: 'Анна',
          middleName: 'Сергеевна',
          lastName: 'Иванова',
          roles: ['teacher', 'parent'],
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
    });
  });

  it('без параметров возвращает всех действующих пользователей с ролями один раз', async () => {
    const namesake = { name: 'Анна', last_name: 'Иванова' };
    await seedUsers(
      {
        ...namesake,
        email: 'users-search-deleted@school.test',
        deleted_at: new Date(),
        roles: ['teacher'],
      },
      { ...namesake, email: 'users-search-roleless@school.test', roles: [] },
    );

    const ids = [...Object.values(actors).map(({ id }) => id), ...seededIds];
    const response = await getUsers('deputy').expect(200);
    const body: unknown = response.body;
    expect(body).toHaveProperty('items.length', ids.length);
    expect(body).toEqual({
      items: expect.arrayContaining(
        ids.map((id) => expect.objectContaining({ id })),
      ),
      total: ids.length,
      page: 1,
      limit: 20,
    });
  });

  it.each([
    ['директору с пустой строкой поиска', 'director', ''],
    ['администратору со строкой из пробелов', 'admin', '   '],
  ] as const)('показывает список %s', async (_label, role, search) => {
    await expectPage(getUsers(role, { role: 'director', search }), [
      actors.director.id,
    ]);
  });

  it('сортирует по фамилии, имени, отчеству и ID и сохраняет порядок и total на границах страниц', async () => {
    const sameName = { last_name: 'Ёжова', name: 'Борис' };
    const [last, withoutMiddle, first, highId, lowId, otherMiddle] =
      await seedUsers(
        {
          email: 'users-search-sort-last@school.test',
          last_name: 'Жукова',
          name: 'Алина',
        },
        { ...sameName, email: 'users-search-sort-no-middle@school.test' },
        {
          ...sameName,
          email: 'users-search-sort-first@school.test',
          name: 'алексей',
          middle_name: 'Яковлевич',
        },
        {
          ...sameName,
          email: 'users-search-sort-high@school.test',
          middle_name: 'Андреевич',
          id: '00000000-0000-4000-8000-000000000002',
        },
        {
          email: 'users-search-sort-low@school.test',
          last_name: 'ёжова',
          name: 'борис',
          middle_name: 'андреевич',
          id: '00000000-0000-4000-8000-000000000001',
        },
        {
          ...sameName,
          email: 'users-search-sort-other-middle@school.test',
          middle_name: 'борисович',
        },
      );
    const search = 'users-search-sort-';
    const ordered = [first, lowId, highId, otherMiddle, withoutMiddle, last];

    await expectPage(getUsers('deputy', { search }), ordered);
    for (const [page, ids] of [
      [1, [first, lowId]],
      [2, [highId, otherMiddle]],
      [3, [withoutMiddle, last]],
      [4, []],
    ] as const) {
      const limit = 2;
      await expectPage(getUsers('deputy', { search, page, limit }), ids, {
        total: ordered.length,
        page,
        limit,
      });
    }
  });

  it('ищет начала слов ФИО в любом порядке и не использует одно слово дважды', async () => {
    const [alexander] = await seedUsers({
      email: 'users-search-alexander@school.test',
      last_name: 'Иванов',
      name: 'Александр',
    });

    for (const search of ['Иванов Ал', '  ал   ИВАНОВ  ']) {
      await expectPage(getUsers('deputy', { search }), [alexander]);
    }
    await expectPage(getUsers('deputy', { search: 'Иванов Иван' }), []);
  });

  it('приравнивает е и ё в ФИО и ставит целое слово раньше префикса', async () => {
    const [partial, exact] = await seedUsers(
      {
        email: 'users-search-prefix@school.test',
        last_name: 'Белов',
        name: 'Иван',
        middle_name: 'Семенович',
      },
      {
        email: 'users-search-exact@school.test',
        last_name: 'Яковлев',
        name: 'Семён',
      },
    );

    await expectPage(getUsers('deputy', { search: 'СЕМЕН' }), [exact, partial]);
  });

  it('ищет без учёта регистра внутри логина и email и ставит точный логин выше подстроки email', async () => {
    const [email, login] = await seedUsers(
      {
        email: 'users-sofia.search@school.test',
        last_name: 'Белова',
        name: 'Анна',
      },
      {
        login: 'sofia.search',
        last_name: 'Яковлева',
        name: 'Софья',
        roles: ['student'],
      },
    );

    await expectPage(getUsers('deputy', { search: 'SOFIA.SEARCH' }), [
      login,
      email,
    ]);
    await expectPage(getUsers('deputy', { search: 'FIA.SEA' }), [email, login]);
  });

  it('воспринимает % и _ в поиске буквально', async () => {
    const account = { last_name: 'Морозова', name: 'Ирина' };
    const [percent, underscore] = await seedUsers(
      { ...account, email: 'users-search-mark%a@school.test' },
      { ...account, email: 'users-search-mark_a@school.test' },
      { ...account, email: 'users-search-markxa@school.test' },
    );

    await expectPage(getUsers('deputy', { search: 'mark%a' }), [percent]);
    await expectPage(getUsers('deputy', { search: 'mark_a' }), [underscore]);
  });

  it('принимает граничные значения page и limit и сохраняет total', async () => {
    await expectPage(
      getUsers('deputy', { role: 'director', page: 1, limit: 1 }),
      [actors.director.id],
      { limit: 1 },
    );
    const page = 2_147_483_647;
    const limit = 100;
    await expectPage(
      getUsers('deputy', { role: 'director', page, limit }),
      [],
      {
        total: 1,
        page,
        limit,
      },
    );
  });

  it('требует входа для получения списка', async () => {
    await getUsers().expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
  });

  it.each(['student', 'parent', 'teacher'] as const)(
    'запрещает получение списка с ролью %s',
    async (role) => {
      await getUsers(role).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    },
  );

  it.each([
    ['нулевой номер страницы', { page: 0 }, 'page must not be less than 1'],
    [
      'номер страницы больше максимума',
      { page: 2_147_483_648 },
      'page must not be greater than 2147483647',
    ],
    ['нулевой размер страницы', { limit: 0 }, 'limit must not be less than 1'],
    [
      'размер страницы больше максимума',
      { limit: 101 },
      'limit must not be greater than 100',
    ],
    [
      'размер страницы за границей int с указанием лимита выдачи',
      { limit: 2_147_483_648 },
      'limit must not be greater than 100',
    ],
    [
      'шестнадцатеричный номер страницы',
      { page: '0x1' },
      'page must be an integer number',
    ],
    [
      'экспоненциальную запись размера страницы',
      { limit: '1e1' },
      'limit must be an integer number',
    ],
    [
      'неизвестный параметр',
      { classId: 1 },
      'property classId should not exist',
    ],
    [
      'служебный ключ конструктора',
      { constructor: 'extra' },
      'property constructor should not exist',
    ],
    [
      'нулевой символ в поиске',
      { search: 'Ива\u0000нов' },
      'search содержит недопустимый символ',
    ],
    [
      'повтор поиска',
      { search: ['Иванов', 'Петров'] },
      'search must be a string',
    ],
    [
      'повтор номера страницы',
      { page: [1, 2] },
      'page must be an integer number',
    ],
    [
      'повтор размера страницы',
      { limit: [1, 2] },
      'limit must be an integer number',
    ],
    [
      'повтор роли',
      { role: ['teacher', 'parent'] },
      'role must be one of the following values: admin, student, teacher, director, deputy, parent',
    ],
    [
      'несуществующую роль',
      { role: 'manager' },
      'role must be one of the following values: admin, student, teacher, director, deputy, parent',
    ],
  ] as const)('отклоняет %s', async (_label, query, message) => {
    const response = await getUsers('deputy', query).expect(400);
    const body: unknown = response.body;
    expect(body).toEqual({
      statusCode: 400,
      message: expect.arrayContaining([message]),
      error: 'Bad Request',
    });
  });
});
