import type { CreateSchoolBreakDto } from '@/features/school-breaks/dto/index.js';
import { SchoolBreaksService } from '@/features/school-breaks/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  type Role,
  school_breaks,
  terms,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { BadRequestException, type INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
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
  runInLockQueue,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const schoolBreakFields = {
  id: school_breaks.id,
  academicYearId: school_breaks.academic_year_id,
  type: school_breaks.type,
  name: school_breaks.name,
  startDate: school_breaks.start_date,
  endDate: school_breaks.end_date,
};

const holiday = (
  academicYearId: number,
  startDate: string,
  endDate = startDate,
) => ({
  academicYearId,
  type: 'holiday' as const,
  name: 'День школы',
  startDate,
  endDate,
});

describe('Каникулы и праздники (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let draftYearId: number;
  let currentYearId: number;
  let closedYearId: number;

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const getSchoolBreaks = (academicYearId: number | string, role: Role) =>
    http()
      .get(`/school-breaks?academicYearId=${academicYearId}`)
      .set('Authorization', auth(role));
  const createSchoolBreak = (body: object, role: Role = 'deputy') =>
    http().post('/school-breaks').set('Authorization', auth(role)).send(body);
  const updateSchoolBreak = (
    id: number | string,
    body: object,
    role: Role = 'deputy',
  ) =>
    http()
      .patch(`/school-breaks/${id}`)
      .set('Authorization', auth(role))
      .send(body);
  const deleteSchoolBreak = (id: number | string, role: Role = 'deputy') =>
    http().delete(`/school-breaks/${id}`).set('Authorization', auth(role));

  const getSchoolBreakRows = (academicYearId: number) =>
    db
      .select(schoolBreakFields)
      .from(school_breaks)
      .where(eq(school_breaks.academic_year_id, academicYearId))
      .orderBy(school_breaks.start_date, school_breaks.id);

  const seedSchoolBreaks = (...periods: CreateSchoolBreakDto[]) =>
    db
      .insert(school_breaks)
      .values(
        periods.map((period) => ({
          academic_year_id: period.academicYearId,
          name: period.name,
          type: period.type,
          start_date: period.startDate,
          end_date: period.endDate,
        })),
      )
      .returning(schoolBreakFields);

  const removeCurrentBreaks = async () => {
    await db
      .delete(school_breaks)
      .where(eq(school_breaks.academic_year_id, currentYearId));
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'school-breaks');

    const [draft, current, closed] = await db
      .insert(academic_years)
      .values([
        { start_year: 2084, status: 'draft' },
        { start_year: 2083, status: 'current' },
        { start_year: 2082, status: 'closed' },
      ])
      .returning({ id: academic_years.id });
    draftYearId = draft.id;
    currentYearId = current.id;
    closedYearId = closed.id;
    await seedSchoolBreaks({
      ...holiday(closedYearId, '2082-10-10', '2082-10-12'),
      name: 'Каникулы в архиве',
      type: 'vacation',
    });
  });

  afterAll(async () => {
    const yearIds = [draftYearId, currentYearId, closedYearId];
    await db.delete(terms).where(inArray(terms.academic_year_id, yearIds));
    await db
      .delete(school_breaks)
      .where(inArray(school_breaks.academic_year_id, yearIds));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('создаёт однодневный праздник в черновике, меняет только тип и удаляет период', async () => {
    await getSchoolBreaks(draftYearId, 'deputy').expect(200, []);

    const body = {
      ...holiday(draftYearId, '2084-11-04'),
      name: ' День школы ',
    };
    const created = await createSchoolBreak(body).expect(201);
    const rows = await getSchoolBreakRows(draftYearId);
    expect(rows).toEqual([
      { id: expect.any(Number), ...body, name: 'День школы' },
    ]);
    const [period] = rows;
    expect(created.body).toEqual(period);

    const updated = { ...period, type: 'vacation' };
    await updateSchoolBreak(period.id, { type: 'vacation' }, 'director').expect(
      200,
      updated,
    );
    expect(await getSchoolBreakRows(draftYearId)).toEqual([updated]);
    await getSchoolBreaks(draftYearId, 'director').expect(200, [updated]);

    await deleteSchoolBreak(period.id).expect(204, '');
    expect(await getSchoolBreakRows(draftYearId)).toEqual([]);
  });

  it('требует входа и учитывает статус года и совмещение ролей', async () => {
    onTestFinished(removeCurrentBreaks);
    const body = holiday(currentYearId, '2083-11-04');
    const [existing] = await seedSchoolBreaks(
      holiday(currentYearId, '2083-11-03'),
    );
    for (const pending of [
      http().get(`/school-breaks?academicYearId=${currentYearId}`),
      http().post('/school-breaks').send(body),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }

    for (const role of ['student', 'parent', 'teacher', 'admin'] as const) {
      await getSchoolBreaks(currentYearId, role).expect(200, [existing]);
    }
    for (const [yearId, role] of [
      [draftYearId, 'teacher'],
      [draftYearId, 'admin'],
      [closedYearId, 'admin'],
    ] as const) {
      await getSchoolBreaks(yearId, role).expect(403, {
        statusCode: 403,
        message: 'Нет доступа к календарю этого учебного года',
        error: 'Forbidden',
      });
    }
    for (const req of [
      createSchoolBreak(body, 'teacher'),
      createSchoolBreak(body, 'admin'),
      updateSchoolBreak(existing.id, { type: 'vacation' }, 'admin'),
      deleteSchoolBreak(existing.id, 'admin'),
    ]) {
      await req.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getSchoolBreakRows(currentYearId)).toEqual([existing]);

    const adminId = users.admin.id;
    await db.insert(users_roles).values({ user_id: adminId, role: 'deputy' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, adminId), eq(users_roles.role, 'deputy')),
        );
    });
    await getSchoolBreaks(closedYearId, 'admin').expect(
      200,
      await getSchoolBreakRows(closedYearId),
    );
    const created = await createSchoolBreak(body, 'admin').expect(201);
    const rows = await getSchoolBreakRows(currentYearId);
    expect(rows).toEqual([existing, { id: expect.any(Number), ...body }]);
    expect(created.body).toEqual(rows[1]);
  });

  it('отклоняет неверные идентификаторы и поля при создании', async () => {
    const body = holiday(currentYearId, '2083-11-04');
    for (const id of ['0', '1e2', '2147483648']) {
      await getSchoolBreaks(id, 'deputy').expect(400);
    }
    await updateSchoolBreak('-1', { type: 'vacation' }).expect(400);
    await deleteSchoolBreak('1.5').expect(400);

    for (const invalidBody of [
      { ...body, academicYearId: String(currentYearId) },
      { ...body, type: 'weekend' },
      { ...body, name: ' \t ' },
      { ...body, name: 'Я'.repeat(101) },
      { ...body, startDate: '2083-11-4' },
      { ...body, endDate: undefined },
    ]) {
      await createSchoolBreak(invalidBody).expect(400);
    }
    expect(await getSchoolBreakRows(currentYearId)).toEqual([]);
  });

  it('отклоняет пустой PATCH, одиночную дату, null и смену года', async () => {
    onTestFinished(removeCurrentBreaks);
    const [period] = await seedSchoolBreaks(
      holiday(currentYearId, '2083-11-04'),
    );

    await updateSchoolBreak(period.id, {}).expect(400, {
      statusCode: 400,
      message: 'Укажите название, тип или даты',
      error: 'Bad Request',
    });
    for (const dates of [
      { startDate: '2083-11-05' },
      { endDate: '2083-11-05' },
    ]) {
      await updateSchoolBreak(period.id, dates).expect(400, {
        statusCode: 400,
        message: 'Укажите обе даты',
        error: 'Bad Request',
      });
    }
    for (const invalidBody of [
      { name: null },
      { type: null },
      { startDate: null, endDate: period.endDate },
      { startDate: period.startDate, endDate: null },
      { academicYearId: draftYearId },
    ]) {
      await updateSchoolBreak(period.id, invalidBody).expect(400);
    }
    expect(await getSchoolBreakRows(currentYearId)).toEqual([period]);
  });

  it('отклоняет нулевой символ в названии при создании и изменении периода', async () => {
    onTestFinished(removeCurrentBreaks);
    const [period] = await seedSchoolBreaks(
      holiday(currentYearId, '2083-11-04'),
    );
    const name = ' День\u0000 школы ';

    for (const pending of [
      createSchoolBreak({ ...holiday(currentYearId, '2083-11-05'), name }),
      updateSchoolBreak(period.id, { name }),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: ['Название содержит недопустимый символ'],
        error: 'Bad Request',
      });
      expect(await getSchoolBreakRows(currentYearId)).toEqual([period]);
    }
  });

  it('принимает границы года и 29 февраля, сортирует периоды и фильтрует год', async () => {
    onTestFinished(removeCurrentBreaks);
    const periods = [
      { ...holiday(currentYearId, '2084-08-31'), name: 'Я'.repeat(100) },
      holiday(currentYearId, '2084-02-29'),
      holiday(currentYearId, '2083-09-01'),
    ];
    const created: unknown[] = [];
    for (const body of periods) {
      const response = await createSchoolBreak(body).expect(201);
      created.push(response.body);
    }
    const rows = await getSchoolBreakRows(currentYearId);
    expect(rows).toEqual(
      periods.toReversed().map((body) => ({ id: expect.any(Number), ...body })),
    );
    expect(created).toEqual(rows.toReversed());
    await getSchoolBreaks(currentYearId, 'teacher').expect(200, rows);
  });

  it('отклоняет несуществующую дату, выход за границы и обратный диапазон', async () => {
    await createSchoolBreak(holiday(currentYearId, '2084-02-30')).expect(400, {
      statusCode: 400,
      message: 'Указана несуществующая календарная дата',
      error: 'Bad Request',
    });
    for (const [startDate, endDate] of [
      ['2083-08-31', '2083-09-01'],
      ['2084-08-31', '2084-09-01'],
    ]) {
      await createSchoolBreak(
        holiday(currentYearId, startDate, endDate),
      ).expect(400, {
        statusCode: 400,
        message: 'Даты должны входить в границы учебного года',
        error: 'Bad Request',
      });
    }
    await createSchoolBreak(
      holiday(currentYearId, '2083-11-05', '2083-11-04'),
    ).expect(400, {
      statusCode: 400,
      message: 'Дата окончания не может быть раньше даты начала',
      error: 'Bad Request',
    });
    expect(await getSchoolBreakRows(currentYearId)).toEqual([]);
  });

  it('разрешает соседство и смену своих дат, отклоняет общий день с другим периодом', async () => {
    onTestFinished(removeCurrentBreaks);
    const [vacation] = await seedSchoolBreaks({
      ...holiday(currentYearId, '2083-10-10', '2083-10-12'),
      type: 'vacation',
      name: 'Каникулы',
    });
    const body = holiday(currentYearId, '2083-10-13', '2083-10-15');
    const created = await createSchoolBreak(body).expect(201);
    const before = await getSchoolBreakRows(currentYearId);
    expect(before).toEqual([vacation, { id: expect.any(Number), ...body }]);
    const [, period] = before;
    expect(created.body).toEqual(period);

    for (const req of [
      createSchoolBreak(
        holiday(currentYearId, '2083-10-09', vacation.startDate),
      ),
      updateSchoolBreak(period.id, {
        name: 'Новое название',
        startDate: vacation.endDate,
        endDate: period.endDate,
      }),
    ]) {
      await req.expect(409, {
        statusCode: 409,
        message: 'Период пересекается с каникулами или праздником',
        error: 'Conflict',
      });
    }
    expect(await getSchoolBreakRows(currentYearId)).toEqual(before);

    const changes = {
      name: ' Осенний праздник ',
      startDate: '2083-10-14',
      endDate: '2083-10-16',
    };
    const updated = { ...period, ...changes, name: 'Осенний праздник' };
    await updateSchoolBreak(period.id, changes).expect(200, updated);
    expect(await getSchoolBreakRows(currentYearId)).toEqual([
      vacation,
      updated,
    ]);
  });

  it('выдаёт 404 для отсутствующих года и периода, позволяет только читать архив', async () => {
    await getSchoolBreaks(2_147_483_647, 'deputy').expect(404, {
      statusCode: 404,
      message: 'Учебный год не найден',
      error: 'Not Found',
    });
    await updateSchoolBreak(2_147_483_647, { type: 'vacation' }).expect(404, {
      statusCode: 404,
      message: 'Период не найден',
      error: 'Not Found',
    });
    const before = await getSchoolBreakRows(closedYearId);
    const [period] = before;
    await getSchoolBreaks(closedYearId, 'director').expect(200, before);
    for (const req of [
      updateSchoolBreak(period.id, { type: 'holiday' }),
      deleteSchoolBreak(period.id),
    ]) {
      await req.expect(409, {
        statusCode: 409,
        message: 'Нельзя изменять календарь закрытого учебного года',
        error: 'Conflict',
      });
    }
    expect(await getSchoolBreakRows(closedYearId)).toEqual(before);
  });

  it('определяет учебные дни по будням, границам триместра и периодам своего года', async () => {
    onTestFinished(removeCurrentBreaks);
    await db.insert(terms).values({
      academic_year_id: currentYearId,
      number: 2,
      start_date: '2084-03-02',
      end_date: '2084-03-16',
    });
    await seedSchoolBreaks(
      {
        ...holiday(currentYearId, '2084-03-07', '2084-03-09'),
        type: 'vacation',
        name: 'Каникулы',
      },
      holiday(currentYearId, '2084-03-14'),
    );

    const service = app.get(SchoolBreaksService);
    for (const [date, expected] of [
      ['2084-03-01', false], // до триместра
      ['2084-03-02', true], // начало триместра
      ['2084-03-04', false], // суббота
      ['2084-03-05', false], // воскресенье
      ['2084-03-06', true], // перед каникулами
      ['2084-03-07', false], // начало каникул
      ['2084-03-09', false], // конец каникул
      ['2084-03-10', true], // после каникул
      ['2084-03-14', false], // праздник
      ['2084-03-16', true], // конец триместра
      ['2084-03-17', false], // после триместра
    ] as const) {
      await expect(
        service.isSchoolDay(currentYearId, date),
        date,
      ).resolves.toBe(expected);
    }
    await expect(service.isSchoolDay(draftYearId, '2084-03-06')).resolves.toBe(
      false,
    );
    await expect(
      service.isSchoolDay(draftYearId, '2085-02-29'),
    ).rejects.toThrow(
      new BadRequestException('Указана несуществующая календарная дата'),
    );
  });

  it.each([
    [{ end_date: '2083-11-03' }, 'school_breaks_end_after_start'],
    [{ name: '' }, 'school_breaks_name_length'],
    [{ name: 'Я'.repeat(101) }, 'school_breaks_name_length'],
    [{ name: '\tДень школы' }, 'school_breaks_name_trimmed'],
  ])(
    'база отклоняет прямую запись %j с нарушением %s',
    async (override, constraint) => {
      await expect(
        db.insert(school_breaks).values({
          academic_year_id: currentYearId,
          name: 'День школы',
          type: 'holiday',
          start_date: '2083-11-04',
          end_date: '2083-11-04',
          ...override,
        }),
      ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
      expect(await getSchoolBreakRows(currentYearId)).toEqual([]);
    },
  );

  it('не создаёт праздник, если во время ожидания записи завучу заблокировали вход', async () => {
    onTestFinished(removeCurrentBreaks);
    const before = await getSchoolBreakRows(currentYearId);
    const denied = await runAfterLoginBlock(
      db,
      lockAcademicYear(currentYearId),
      users.deputy.id,
      users.director.id,
      createSchoolBreak(holiday(currentYearId, '2083-11-04')).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getSchoolBreakRows(currentYearId)).toEqual(before);
  }, 10_000);

  it('при конкурентном создании сохраняет один из пересекающихся периодов', async () => {
    onTestFinished(removeCurrentBreaks);
    const periods = [
      holiday(currentYearId, '2083-11-04', '2083-11-06'),
      {
        ...holiday(currentYearId, '2083-11-06', '2083-11-08'),
        type: 'vacation',
      },
    ];
    // Блокировка пропускает ранние SELECT и задерживает оба FOR UPDATE.
    const responses = await runWithLock(
      db,
      lockTable(academic_years),
      periods.map((body) => createSchoolBreak(body)),
    );
    const [created, conflict] = responses.toSorted(
      (a, b) => a.status - b.status,
    );
    expect(created.status).toBe(201);
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({
      statusCode: 409,
      message: 'Период пересекается с каникулами или праздником',
      error: 'Conflict',
    });
    const rows = await getSchoolBreakRows(currentYearId);
    expect(rows).toEqual([
      { id: expect.any(Number), ...periods[responses.indexOf(created)] },
    ]);
    expect(created.body).toEqual(rows[0]);
  }, 10_000);

  it('возвращает 404 при переносе уже удалённого периода на занятую дату', async () => {
    onTestFinished(removeCurrentBreaks);
    const [target, other] = await seedSchoolBreaks(
      holiday(currentYearId, '2083-11-04'),
      holiday(currentYearId, '2083-11-06'),
    );

    await runInLockQueue(db, lockAcademicYear(currentYearId), [
      deleteSchoolBreak(target.id).expect(204, ''),
      updateSchoolBreak(target.id, {
        startDate: other.startDate,
        endDate: other.endDate,
      })
        .expect('Content-Type', /json/)
        .expect(404, {
          statusCode: 404,
          message: 'Период не найден',
          error: 'Not Found',
        }),
    ]);
    expect(await getSchoolBreakRows(currentYearId)).toEqual([other]);
  }, 10_000);
});
