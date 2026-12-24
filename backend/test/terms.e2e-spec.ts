import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  type Role,
  rolesEnum,
  terms,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  lockAcademicYear,
  lockTable,
  runAfterLoginBlock,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const missingYearId = 999_999;

type TermPayload = { number: number; startDate: string; endDate: string };

const term = (
  number: number,
  startDate: string,
  endDate: string,
): TermPayload => ({ number, startDate, endDate });
function validTerms(startYear: number): TermPayload[] {
  return [
    term(1, `${startYear}-09-01`, `${startYear}-11-22`),
    term(2, `${startYear}-11-23`, `${startYear + 1}-02-28`),
    term(3, `${startYear + 1}-03-01`, `${startYear + 1}-05-31`),
  ];
}
const limitedRoles: Role[] = ['teacher', 'student', 'parent', 'admin'];
const staffRoles: Role[] = ['director', 'deputy'];

describe('Триместры (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let currentRows: TermRows;
  let closedRows: TermRows;
  const yearIds: number[] = [];
  const years = { current: 0, draft: 0, closed: 0 };

  const termFields = {
    id: terms.id,
    academicYearId: terms.academic_year_id,
    number: terms.number,
    startDate: terms.start_date,
    endDate: terms.end_date,
  };
  type TermRows = Awaited<ReturnType<typeof getTermRows>>;

  const getTermRows = (yearId: number) =>
    db
      .select(termFields)
      .from(terms)
      .where(eq(terms.academic_year_id, yearId))
      .orderBy(terms.number);

  const seedYear = async (
    status: 'draft' | 'current' | 'closed',
    startYear: number,
    termList?: TermPayload[],
  ) => {
    const [year] = await db
      .insert(academic_years)
      .values({ start_year: startYear, status })
      .returning({ id: academic_years.id });
    yearIds.push(year.id);
    if (termList !== undefined) {
      await db.insert(terms).values(
        termList.map(({ number, startDate, endDate }) => ({
          number,
          academic_year_id: year.id,
          start_date: startDate,
          end_date: endDate,
        })),
      );
    }
    return year.id;
  };

  const restoreCurrentTerms = async () => {
    for (const row of currentRows) {
      await db
        .update(terms)
        .set({ start_date: row.startDate, end_date: row.endDate })
        .where(eq(terms.id, row.id));
    }
  };

  const toPayloads = (rows: TermRows): TermPayload[] =>
    rows.map(({ number, startDate, endDate }) => ({
      number,
      startDate,
      endDate,
    }));

  const withIds = (rows: TermRows, yearId: number, payload: TermPayload[]) =>
    payload.map((item, index) => ({
      id: rows[index].id,
      academicYearId: yearId,
      ...item,
    }));

  const saveBody = (yearId: number, termList: TermPayload[]) => ({
    academicYearId: yearId,
    terms: termList,
  });
  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const get = (yearId: number | string, role: Role) =>
    http()
      .get(`/terms?academicYearId=${yearId}`)
      .set('Authorization', auth(role));
  const getQuery = (query: string) =>
    http().get(`/terms${query}`).set('Authorization', auth('deputy'));
  const put = (body: object, role: Role) =>
    http().put('/terms').set('Authorization', auth(role)).send(body);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'terms');
    const currentTerms = validTerms(2075);
    years.current = await seedYear('current', 2075, [
      currentTerms[2],
      currentTerms[0],
      currentTerms[1],
    ]);
    years.draft = await seedYear('draft', 2076);
    years.closed = await seedYear('closed', 2074, validTerms(2074));
    currentRows = await getTermRows(years.current);
    closedRows = await getTermRows(years.closed);
  });

  afterAll(async () => {
    await db.delete(terms).where(inArray(terms.academic_year_id, yearIds));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('требует входа', async () => {
    const body = saveBody(years.current, validTerms(2075));
    for (const pending of [
      http().get(`/terms?academicYearId=${years.current}`),
      http().put('/terms').send(body),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
  });

  it('показывает триместры текущего года по номерам всем ролям', async () => {
    expect(currentRows.map(({ number }) => number)).toEqual([1, 2, 3]);
    for (const role of rolesEnum.enumValues) {
      await get(years.current, role).expect(200, currentRows);
    }
  });

  it('разграничивает доступ ролей к черновику и закрытому году', async () => {
    const body = saveBody(years.draft, validTerms(2076));
    for (const role of limitedRoles) {
      for (const id of [years.draft, years.closed]) {
        await get(id, role).expect(403, {
          statusCode: 403,
          message: 'Нет доступа к триместрам этого учебного года',
          error: 'Forbidden',
        });
      }
      await put(body, role).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    for (const role of staffRoles) {
      await get(years.draft, role).expect(200, []);
      await get(years.closed, role).expect(200, closedRows);
    }
    expect(await getTermRows(years.draft)).toEqual([]);
  });

  it('сохраняет триместры черновика в любом порядке по номерам', async () => {
    const draft = years.draft;
    onTestFinished(async () => {
      await db.delete(terms).where(eq(terms.academic_year_id, draft));
    });
    const termList = validTerms(2076);
    const body = saveBody(draft, [termList[2], termList[0], termList[1]]);
    const response = await put(body, 'deputy').expect(200);
    const rows = await getTermRows(draft);
    expect(toPayloads(rows)).toEqual(termList);
    expect(response.body).toEqual(rows);
    await get(draft, 'director').expect(200, rows);
  });

  it('смещает границы с сохранением id и допускает перерывы и 29 февраля', async () => {
    onTestFinished(restoreCurrentTerms);
    const updated = [
      term(1, '2075-09-01', '2075-09-30'),
      term(2, '2075-10-15', '2076-02-29'),
      term(3, '2076-03-15', '2076-08-31'),
    ];
    const expected = withIds(currentRows, years.current, updated);
    const body = saveBody(years.current, updated);
    const response = await put(body, 'director').expect(200);
    expect(response.body).toEqual(expected);
    expect(await getTermRows(years.current)).toEqual(expected);
    await get(years.current, 'teacher').expect(200, expected);
  });

  it('сохраняет триместры, если во время ожидания записи директору заблокировали вход', async () => {
    onTestFinished(restoreCurrentTerms);
    const updated = toPayloads(currentRows);
    updated[0].endDate = '2075-09-30';
    const denied = await runAfterLoginBlock(
      db,
      lockAcademicYear(years.current),
      users.director.id,
      users.admin.id,
      put(saveBody(years.current, updated), 'director').expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getTermRows(years.current)).toEqual(currentRows);
  }, 10_000);

  it('не перезаписывает сохранённые триместры при пересечении дат', async () => {
    const invalid = validTerms(2075);
    invalid[2].startDate = '2076-02-28';
    await put(saveBody(years.current, invalid), 'deputy').expect(400, {
      statusCode: 400,
      message:
        'Следующий триместр должен начинаться после окончания предыдущего',
      error: 'Bad Request',
    });
    expect(await getTermRows(years.current)).toEqual(currentRows);
  });

  it('возвращает 400 при неверном DTO и не меняет данные', async () => {
    const draft = years.draft;
    const termList = validTerms(2076);
    const body = saveBody(draft, termList);
    const badDate = validTerms(2076);
    badDate[0].startDate = '2076-9-1';
    const requests = [
      getQuery(''),
      getQuery('?academicYearId=abc'),
      getQuery(`?academicYearId=${draft}&extra=1`),
      put({ ...body, extra: true }, 'deputy'),
      put({ ...body, academicYearId: String(draft) }, 'deputy'),
      put(saveBody(draft, termList.slice(0, 2)), 'deputy'),
      put(saveBody(draft, badDate), 'director'),
    ];
    for (const pending of requests) {
      await pending.expect(400);
    }
    expect(await getTermRows(draft)).toEqual([]);
  });

  it('возвращает 404, если учебный год не найден', async () => {
    const invalid = validTerms(2026);
    invalid[1].number = 1;
    const body = saveBody(missingYearId, invalid);
    await get(missingYearId, 'teacher').expect(404, {
      statusCode: 404,
      message: 'Учебный год не найден',
      error: 'Not Found',
    });
    await put(body, 'director').expect(404, {
      statusCode: 404,
      message: 'Учебный год не найден',
      error: 'Not Found',
    });
  });

  it('возвращает 409 при попытке изменить триместры закрытого года', async () => {
    const invalid = validTerms(2074);
    invalid[1].number = 1;
    const body = saveBody(years.closed, invalid);
    await put(body, 'deputy').expect(409, {
      statusCode: 409,
      message: 'Нельзя изменять триместры в закрытом учебном году',
      error: 'Conflict',
    });
    expect(await getTermRows(years.closed)).toEqual(closedRows);
  });

  it('сохраняет согласованные триместры при конкурирующих PUT', async () => {
    onTestFinished(restoreCurrentTerms);
    const payloadA = [
      term(1, '2075-09-02', '2075-11-15'),
      term(2, '2075-11-16', '2076-02-20'),
      term(3, '2076-03-02', '2076-05-30'),
    ];
    const payloadB = [
      term(1, '2075-09-05', '2075-11-25'),
      term(2, '2075-11-26', '2076-02-28'),
      term(3, '2076-03-05', '2076-06-10'),
    ];
    const bodies = [
      saveBody(years.current, [payloadA[2], payloadA[0], payloadA[1]]),
      saveBody(years.current, [payloadB[1], payloadB[2], payloadB[0]]),
    ];
    const expectedA = withIds(currentRows, years.current, payloadA);
    const expectedB = withIds(currentRows, years.current, payloadB);
    const responses = await runWithLock(db, lockTable(academic_years), [
      put(bodies[0], 'deputy').expect('Content-Type', /json/),
      put(bodies[1], 'director').expect('Content-Type', /json/),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect(responses[0].body).toEqual(expectedA);
    expect(responses[1].body).toEqual(expectedB);
    const finalRows = await getTermRows(years.current);
    expect([expectedA, expectedB]).toContainEqual(finalRows);
    await get(years.current, 'teacher').expect(200, finalRows);
  }, 10_000);
});
