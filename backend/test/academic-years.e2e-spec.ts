import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  type Role,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  lockAcademicYear,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const testYears = [2023, 2024, 2025, 2026, 2027, 2028, 2098, 2099, 2100];

describe('Учебные годы (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;

  const getAcademicYears = (role: Role) =>
    request(app.getHttpServer())
      .get('/academic-years')
      .set('Authorization', `Bearer ${users[role].accessToken}`);

  const startNextYear = (currentYearId: number | string, role: Role) =>
    request(app.getHttpServer())
      .post('/academic-years/start-next')
      .set('Authorization', `Bearer ${users[role].accessToken}`)
      .send({ currentYearId });

  const patchMaxClassNumber = (
    id: number | string,
    body: object,
    role?: Role,
  ) => {
    const pending = request(app.getHttpServer())
      .patch(`/academic-years/${id}/max-class-number`)
      .send(body);
    return role
      ? pending.set('Authorization', `Bearer ${users[role].accessToken}`)
      : pending;
  };

  const getRows = () =>
    db
      .select({
        id: academic_years.id,
        startYear: academic_years.start_year,
        status: academic_years.status,
        maxClassNumber: academic_years.max_class_number,
      })
      .from(academic_years)
      .where(inArray(academic_years.start_year, testYears))
      .orderBy(academic_years.start_year);

  const seedPair = async (currentYear = 2026, draftYear = currentYear + 1) => {
    await db.insert(academic_years).values([
      { start_year: currentYear, status: 'current' },
      { start_year: draftYear, status: 'draft', max_class_number: 9 },
    ]);
    return getRows();
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'academic-years');
  });

  afterEach(async () => {
    await db
      .delete(academic_years)
      .where(inArray(academic_years.start_year, testYears));
  });

  afterAll(async () => {
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('требует входа для чтения, смены года и изменения выпускного класса', async () => {
    const before = await seedPair();
    for (const pending of [
      request(app.getHttpServer()).get('/academic-years'),
      request(app.getHttpServer()).get('/academic-years/archive'),
      request(app.getHttpServer())
        .post('/academic-years/start-next')
        .send({ currentYearId: before[0].id }),
      patchMaxClassNumber(before[1].id, { maxClassNumber: 8 }),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    expect(await getRows()).toEqual(before);
  });

  it('показывает только закрытые годы от нового к старому завучу и директору', async () => {
    await seedPair();
    const archive = (role: Role) =>
      request(app.getHttpServer())
        .get('/academic-years/archive')
        .set('Authorization', `Bearer ${users[role].accessToken}`);
    await archive('deputy').expect(200, []);
    const [oldest, newest, middle] = await db
      .insert(academic_years)
      .values([
        { start_year: 2023, max_class_number: 8, status: 'closed' },
        { start_year: 2025, max_class_number: 9, status: 'closed' },
        { start_year: 2024, max_class_number: 6, status: 'closed' },
      ])
      .returning({ id: academic_years.id });
    const before = await getRows();
    const expected = [
      { id: newest.id, startYear: 2025, maxClassNumber: 9 },
      { id: middle.id, startYear: 2024, maxClassNumber: 6 },
      { id: oldest.id, startYear: 2023, maxClassNumber: 8 },
    ];
    await archive('admin').expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    await db.insert(users_roles).values({
      user_id: users.admin.id,
      role: 'deputy',
    });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.admin.id),
            eq(users_roles.role, 'deputy'),
          ),
        );
    });
    for (const role of ['director', 'admin'] as const) {
      await archive(role).expect(200, expected);
    }
    expect(await getRows()).toEqual(before);
  });

  it('возвращает 404 до инициализации', async () => {
    await getAcademicYears('deputy').expect(404, {
      statusCode: 404,
      message: 'Текущий учебный год или черновик не создан',
      error: 'Not Found',
    });
    await getAcademicYears('parent').expect(404, {
      statusCode: 404,
      message: 'Текущий учебный год не создан',
      error: 'Not Found',
    });
  });

  it('показывает только текущий год ролям без прав завуча или директора', async () => {
    const [current] = await seedPair();
    const adminId = users.admin.id;
    const expected = {
      current: { id: current.id, startYear: 2026, maxClassNumber: 7 },
    };
    for (const role of ['admin', 'teacher', 'parent', 'student'] as const) {
      await getAcademicYears(role).expect(200, expected);
    }

    await db.insert(users_roles).values({ user_id: adminId, role: 'teacher' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, adminId),
            eq(users_roles.role, 'teacher'),
          ),
        );
    });
    await getAcademicYears('admin').expect(200, expected);
  });

  it.each([
    ['отсутствует', false],
    ['создан не на следующий год', true],
  ] as const)(
    'не закрывает текущий год, если черновик %s',
    async (_label, wrongYear) => {
      if (wrongYear) {
        await seedPair(2026, 2028);
        await getAcademicYears('director').expect(409, {
          statusCode: 409,
          message: 'Нет корректного черновика следующего учебного года',
          error: 'Conflict',
        });
      } else {
        await db
          .insert(academic_years)
          .values({ start_year: 2026, status: 'current' });
        await getAcademicYears('director').expect(404, {
          statusCode: 404,
          message: 'Текущий учебный год или черновик не создан',
          error: 'Not Found',
        });
      }
      const before = await getRows();
      const [current] = before;
      await getAcademicYears('admin').expect(200, {
        current: { id: current.id, startYear: 2026, maxClassNumber: 7 },
      });
      await startNextYear(before[0].id, 'director').expect(409, {
        statusCode: 409,
        message: 'Нет корректного черновика следующего учебного года',
        error: 'Conflict',
      });
      expect(await getRows()).toEqual(before);
    },
  );

  it('не меняет год при отказе по роли или неверном ID', async () => {
    const before = await seedPair();
    await startNextYear(before[0].id, 'teacher').expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    for (const id of [0, 2_147_483_648, String(before[0].id)]) {
      await startNextYear(id, 'deputy').expect(400);
    }
    expect(await getRows()).toEqual(before);
  });

  it('сохраняет выпускной класс черновика при запуске года директором', async () => {
    const [current, draft] = await seedPair();
    const activeYear = { id: current.id, startYear: 2026, maxClassNumber: 7 };
    const updatedDraft = { id: draft.id, startYear: 2027, maxClassNumber: 8 };
    await patchMaxClassNumber(draft.id, { maxClassNumber: 8 }, 'deputy').expect(
      200,
      updatedDraft,
    );
    await getAcademicYears('admin').expect(200, { current: activeYear });
    await getAcademicYears('deputy').expect(200, {
      current: activeYear,
      draft: updatedDraft,
    });

    const response = await startNextYear(current.id, 'director').expect(200);
    const rows = await getRows();
    expect(rows).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current', maxClassNumber: 8 },
      {
        id: expect.any(Number),
        startYear: 2028,
        status: 'draft',
        maxClassNumber: 8,
      },
    ]);
    const expected = {
      current: updatedDraft,
      draft: { id: rows[2].id, startYear: 2028, maxClassNumber: 8 },
    };
    expect(response.body).toEqual(expected);
    await getAcademicYears('director').expect(200, expected);
    await getAcademicYears('admin').expect(200, { current: updatedDraft });
  });

  it('создаёт черновик 2100 года и отклоняет его запуск до записи', async () => {
    const [current, draft] = await seedPair(2098);
    const response = await startNextYear(current.id, 'director').expect(200);
    const rows = await getRows();
    expect(rows).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current' },
      {
        id: expect.any(Number),
        startYear: 2100,
        status: 'draft',
        maxClassNumber: 9,
      },
    ]);
    expect(response.body).toEqual({
      current: { id: draft.id, startYear: 2099, maxClassNumber: 9 },
      draft: { id: rows[2].id, startYear: 2100, maxClassNumber: 9 },
    });

    await rejectTableWrites(db, academic_years, 'test_academic_years_limit');
    await startNextYear(draft.id, 'director').expect(409, {
      statusCode: 409,
      message: 'Достигнут предел поддерживаемых учебных лет',
      error: 'Conflict',
    });
    expect(await getRows()).toEqual(rows);
  });

  it('отклоняет изменения администратора до проверки DTO', async () => {
    const before = await seedPair();
    const draftId = before[1].id;
    const body = { maxClassNumber: 8 };
    for (const pending of [
      ...(['teacher', 'student', 'parent', 'admin'] as const).map((role) =>
        patchMaxClassNumber(draftId, body, role),
      ),
      patchMaxClassNumber(draftId, {}, 'admin'),
      startNextYear(before[0].id, 'admin'),
      startNextYear('не число', 'admin'),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getRows()).toEqual(before);
  });

  it('принимает границы диапазона и повтор PATCH для администратора с ролью завуча или директора', async () => {
    const [current, draft] = await seedPair();
    await patchMaxClassNumber(
      draft.id,
      { maxClassNumber: 1 },
      'director',
    ).expect(200, {
      id: draft.id,
      startYear: draft.startYear,
      maxClassNumber: 1,
    });
    expect(await getRows()).toEqual([current, { ...draft, maxClassNumber: 1 }]);

    const staffIds = [users.deputy.id, users.director.id];
    await db
      .insert(users_roles)
      .values(staffIds.map((user_id) => ({ user_id, role: 'admin' as const })));
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            inArray(users_roles.user_id, staffIds),
            eq(users_roles.role, 'admin'),
          ),
        );
    });
    for (const role of ['deputy', 'director'] as const) {
      await patchMaxClassNumber(draft.id, { maxClassNumber: 11 }, role).expect(
        200,
        { id: draft.id, startYear: draft.startYear, maxClassNumber: 11 },
      );
      expect(await getRows()).toEqual([
        current,
        { ...draft, maxClassNumber: 11 },
      ]);
      await getAcademicYears(role).expect(200, {
        current: { id: current.id, startYear: 2026, maxClassNumber: 7 },
        draft: { id: draft.id, startYear: 2027, maxClassNumber: 11 },
      });
    }
  });

  it('отклоняет неверный ID и тело PATCH, сохраняя выпускной класс', async () => {
    const before = await seedPair();
    const draftId = before[1].id;
    for (const id of ['abc', '0', '1e1', '1.0', '0x10', '2147483648']) {
      await patchMaxClassNumber(id, { maxClassNumber: 8 }, 'deputy').expect(
        400,
      );
    }
    for (const body of [
      {},
      { maxClassNumber: null },
      { maxClassNumber: '8' },
      { maxClassNumber: 8.5 },
      { maxClassNumber: 0 },
      { maxClassNumber: 12 },
      { maxClassNumber: 8, extra: true },
    ]) {
      await patchMaxClassNumber(draftId, body, 'deputy').expect(400);
    }
    expect(await getRows()).toEqual(before);
  });

  it('отклоняет PATCH для отсутствующего, текущего и закрытого года', async () => {
    const [current] = await seedPair();
    const [closed] = await db
      .insert(academic_years)
      .values({ start_year: 2025, status: 'closed', max_class_number: 11 })
      .returning({ id: academic_years.id });
    const before = await getRows();
    const body = { maxClassNumber: 8 };
    await patchMaxClassNumber(999_999, body, 'deputy').expect(404, {
      statusCode: 404,
      message: 'Учебный год не найден',
      error: 'Not Found',
    });
    for (const id of [current.id, closed.id]) {
      await patchMaxClassNumber(id, body, 'director').expect(409, {
        statusCode: 409,
        message:
          'Менять выпускной класс можно только в черновике учебного года',
        error: 'Conflict',
      });
    }
    expect(await getRows()).toEqual(before);
  });

  it('база отклоняет выпускной класс вне диапазона при прямой записи', async () => {
    const before = await seedPair();
    for (const maxClassNumber of [0, 12]) {
      await expect(
        db
          .update(academic_years)
          .set({ max_class_number: maxClassNumber })
          .where(eq(academic_years.id, before[1].id)),
      ).rejects.toMatchObject({
        cause: {
          code: '23514',
          constraint: 'academic_years_max_class_number_range',
        },
      });
    }
    expect(await getRows()).toEqual(before);
  });

  it('откатывает обе смены статуса, если год нового черновика уже занят', async () => {
    await seedPair();
    await db
      .insert(academic_years)
      .values({ start_year: 2028, status: 'closed', max_class_number: 11 });
    const before = await getRows();
    await startNextYear(before[0].id, 'deputy').expect(409, {
      statusCode: 409,
      message: 'Такой год уже создан',
      error: 'Conflict',
    });
    expect(await getRows()).toEqual(before);
  });

  it.each(['повторный запуск года', 'изменение выпускного класса'] as const)(
    'после запуска отклоняет ожидавший блокировку запрос на %s',
    async (operation) => {
      const [current, draft] = await seedPair();
      const anotherStart = operation === 'повторный запуск года';
      const pending = anotherStart
        ? startNextYear(current.id, 'director')
        : patchMaxClassNumber(draft.id, { maxClassNumber: 8 }, 'director');

      const [started] = await runInLockQueue(db, lockAcademicYear(draft.id), [
        startNextYear(current.id, 'deputy')
          .expect('Content-Type', /json/)
          .expect(200),
        pending.expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message: anotherStart
            ? 'Указанный учебный год больше не текущий'
            : 'Менять выпускной класс можно только в черновике учебного года',
          error: 'Conflict',
        }),
      ]);

      const rows = await getRows();
      expect(rows).toEqual([
        { ...current, status: 'closed' },
        { ...draft, status: 'current' },
        {
          id: expect.any(Number),
          startYear: 2028,
          status: 'draft',
          maxClassNumber: 9,
        },
      ]);
      expect(started.body).toEqual({
        current: { id: draft.id, startYear: 2027, maxClassNumber: 9 },
        draft: { id: rows[2].id, startYear: 2028, maxClassNumber: 9 },
      });
    },
    10_000,
  );
});
