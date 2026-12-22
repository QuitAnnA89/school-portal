import { type Database, DB } from '@/infrastructure/db/index.js';
import { academic_years, type Role } from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  lockTable,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const testYears = [2025, 2026, 2027, 2028];

describe('Учебные годы (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;

  const getAcademicYears = () =>
    request(app.getHttpServer())
      .get('/academic-years')
      .set('Authorization', `Bearer ${users.teacher.accessToken}`);

  const startNextYear = (currentYearId: number | string, role: Role) =>
    request(app.getHttpServer())
      .post('/academic-years/start-next')
      .set('Authorization', `Bearer ${users[role].accessToken}`)
      .send({ currentYearId });

  const getRows = () =>
    db
      .select({
        id: academic_years.id,
        startYear: academic_years.start_year,
        status: academic_years.status,
      })
      .from(academic_years)
      .where(inArray(academic_years.start_year, testYears))
      .orderBy(academic_years.start_year);

  const seedPair = async (draftYear = 2027) => {
    await db.insert(academic_years).values([
      { start_year: 2026, status: 'current' },
      { start_year: draftYear, status: 'draft' },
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

  it('требует входа для чтения и смены года', async () => {
    await request(app.getHttpServer()).get('/academic-years').expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    await request(app.getHttpServer())
      .post('/academic-years/start-next')
      .send({ currentYearId: 1 })
      .expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
  });

  it('возвращает 404 до инициализации', async () => {
    await getAcademicYears().expect(404, {
      statusCode: 404,
      message: 'Текущий учебный год или черновик не создан',
      error: 'Not Found',
    });
  });

  it.each([
    ['отсутствует', false],
    ['создан не на следующий год', true],
  ] as const)(
    'не закрывает текущий год, если черновик %s',
    async (_label, wrongYear) => {
      if (wrongYear) {
        await seedPair(2028);
        await getAcademicYears().expect(409, {
          statusCode: 409,
          message: 'Нет корректного черновика следующего учебного года',
          error: 'Conflict',
        });
      } else {
        await db
          .insert(academic_years)
          .values({ start_year: 2026, status: 'current' });
        await getAcademicYears().expect(404, {
          statusCode: 404,
          message: 'Текущий учебный год или черновик не создан',
          error: 'Not Found',
        });
      }
      const before = await getRows();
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

  it('администратор начинает следующий год, архив не попадает в ответ', async () => {
    const [current, draft] = await seedPair();
    const response = await startNextYear(current.id, 'admin').expect(200);
    const rows = await getRows();
    expect(rows).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current' },
      { id: expect.any(Number), startYear: 2028, status: 'draft' },
    ]);
    const expected = {
      current: { id: draft.id, startYear: 2027 },
      draft: { id: rows[2].id, startYear: 2028 },
    };
    expect(response.body).toEqual(expected);
    await getAcademicYears().expect(200, expected);
  });

  it('откатывает обе смены статуса, если год нового черновика уже занят', async () => {
    await seedPair();
    await db
      .insert(academic_years)
      .values({ start_year: 2028, status: 'closed' });
    const before = await getRows();
    await startNextYear(before[0].id, 'deputy').expect(409, {
      statusCode: 409,
      message: 'Такой год уже создан',
      error: 'Conflict',
    });
    expect(await getRows()).toEqual(before);
  });

  it('два запроса с одним ID сдвигают год только один раз', async () => {
    const [current, draft] = await seedPair();
    const responses = await runWithLock(db, lockTable(academic_years), [
      startNextYear(current.id, 'deputy'),
      startNextYear(current.id, 'director'),
    ]);
    const statuses = responses
      .map(({ status }) => status)
      .sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const rows = await getRows();
    expect(rows).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current' },
      { id: expect.any(Number), startYear: 2028, status: 'draft' },
    ]);
    expect(responses.find(({ status }) => status === 200)?.body).toEqual({
      current: { id: draft.id, startYear: 2027 },
      draft: { id: rows[2].id, startYear: 2028 },
    });
    expect(responses.find(({ status }) => status === 409)?.body).toEqual({
      statusCode: 409,
      message: 'Указанный учебный год больше не текущий',
      error: 'Conflict',
    });
  }, 10_000);
});
