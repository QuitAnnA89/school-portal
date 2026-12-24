import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  bell_blocks,
  bell_schedules,
  classes,
  type Role,
  school_breaks,
  terms,
  users_roles,
  type Weekday,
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
  lockTable,
  rejectTableWrites,
  runAfterLoginBlock,
  runInLockQueue,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const missingId = 2_147_483_647;
const lesson = (startTime: string, endTime: string) => ({
  type: 'lesson' as const,
  startTime,
  endTime,
});
const dayFor = (
  classId: string,
  effectiveFrom = '2086-09-02',
  weekday: Weekday = 'monday',
) => ({ classId, weekday, effectiveFrom, blocks: [lesson('08:30', '09:10')] });

describe('Звонки (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let academicYearId: number;
  let versionYearId: number;
  let closedYearId: number;
  let atomicClassId: string;
  let closedClassId: string;
  const classId = '00000000-0000-4000-8000-000000000040';
  const previewClassId = '00000000-0000-4000-8000-000000000030';
  const juniorClassId = '00000000-0000-4000-8000-000000000020';
  const seniorClassId = '00000000-0000-4000-8000-000000000010';

  const http = () => request(app.getHttpServer());
  const auth = (role: Role = 'deputy') => `Bearer ${users[role].accessToken}`;
  const get = (query: object = { classId }) =>
    http()
      .get('/bell-times')
      .query({ academicYearId, ...query })
      .set('Authorization', auth());
  const put = (days: object[], yearId = academicYearId) =>
    http()
      .put('/bell-times')
      .set('Authorization', auth())
      .send({ academicYearId: yearId, days });
  const shorten = (body: object) =>
    http().post('/bell-times/shorten').set('Authorization', auth()).send(body);
  const remove = (id: number) =>
    http().delete(`/bell-times/${id}`).set('Authorization', auth());
  const clearClassSchedules = async () => {
    await db.delete(bell_schedules).where(eq(bell_schedules.class_id, classId));
  };

  const getSchedules = (id = classId) =>
    db
      .select({
        id: bell_schedules.id,
        classId: bell_schedules.class_id,
        weekday: bell_schedules.weekday,
        effectiveFrom: bell_schedules.effective_from,
        oneOff: bell_schedules.one_off,
      })
      .from(bell_schedules)
      .where(eq(bell_schedules.class_id, id))
      .orderBy(
        bell_schedules.weekday,
        bell_schedules.effective_from,
        bell_schedules.one_off,
      );

  const getBlocks = (id: number) =>
    db
      .select({
        position: bell_blocks.position,
        type: bell_blocks.type,
        startTime: bell_blocks.start_time,
        endTime: bell_blocks.end_time,
      })
      .from(bell_blocks)
      .where(eq(bell_blocks.schedule_id, id))
      .orderBy(bell_blocks.position);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'bell-times');

    const [year, versionYear, closedYear] = await db
      .insert(academic_years)
      .values([
        { start_year: 2086, status: 'draft' },
        { start_year: 2087, status: 'current' },
        { start_year: 2085, status: 'closed' },
      ])
      .returning({ id: academic_years.id });
    academicYearId = year.id;
    versionYearId = versionYear.id;
    closedYearId = closedYear.id;

    const [, , atomicClass, closedClass] = await db
      .insert(classes)
      .values([
        { id: classId, academic_year_id: academicYearId, class_number: 3 },
        {
          id: previewClassId,
          academic_year_id: academicYearId,
          class_number: 4,
        },
        { academic_year_id: academicYearId, class_number: 5 },
        { academic_year_id: closedYearId, class_number: 3 },
        { id: juniorClassId, academic_year_id: versionYearId, class_number: 3 },
        { id: seniorClassId, academic_year_id: versionYearId, class_number: 4 },
      ])
      .returning({ id: classes.id });
    atomicClassId = atomicClass.id;
    closedClassId = closedClass.id;

    await db.insert(terms).values([
      {
        academic_year_id: academicYearId,
        number: 1,
        start_date: '2086-09-01',
        end_date: '2086-11-30',
      },
      {
        academic_year_id: versionYearId,
        number: 1,
        start_date: '2087-09-01',
        end_date: '2087-11-30',
      },
    ]);
  });

  afterAll(async () => {
    const yearIds = [academicYearId, versionYearId, closedYearId];
    const classIds = [
      classId,
      previewClassId,
      atomicClassId,
      closedClassId,
      juniorClassId,
      seniorClassId,
    ];
    await db
      .delete(bell_schedules)
      .where(inArray(bell_schedules.class_id, classIds));
    await db.delete(classes).where(inArray(classes.id, classIds));
    await db
      .delete(school_breaks)
      .where(inArray(school_breaks.academic_year_id, yearIds));
    await db.delete(terms).where(inArray(terms.academic_year_id, yearIds));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('при конкурентном создании и замене сохраняет одну полную сетку, удаляет её отдельно от другой версии', async () => {
    onTestFinished(clearClassSchedules);
    await get().expect(200, []);

    const day = { classId, weekday: 'monday', effectiveFrom: '2086-09-02' };
    const blocks = [
      { type: 'lesson', startTime: '08:30', endTime: '09:10' },
      { type: 'break', startTime: '09:10', endTime: '09:20' },
      { type: 'extra', startTime: '09:20', endTime: '09:40' },
      { type: 'lunch', startTime: '09:40', endTime: '10:00' },
      { type: 'lesson', startTime: '10:00', endTime: '10:40' },
    ];
    const create = () => put([{ ...day, blocks }]);
    const responses = await runWithLock(db, lockTable(academic_years), [
      create(),
      create(),
    ]);
    const schedules = await getSchedules();
    expect(schedules).toEqual([
      { id: expect.any(Number), ...day, oneOff: false },
    ]);
    const [{ id }] = schedules;
    const schedule = { id, ...day, oneOff: false };
    for (const response of responses) {
      expect(response.status).toBe(200);
      const body: unknown = response.body;
      expect(body).toEqual([
        {
          ...schedule,
          blocks: blocks.map((block, i) => ({
            ...block,
            lessonNumber: [1, null, null, null, 2][i],
          })),
        },
      ]);
    }
    expect(await getBlocks(id)).toEqual(
      blocks.map(({ type, startTime, endTime }, index) => ({
        position: index + 1,
        type,
        startTime: `${startTime}:00`,
        endTime: `${endTime}:00`,
      })),
    );

    const later = dayFor(classId, '2086-09-16');
    const laterResponse = await put([later]).expect(200);
    const [, laterSchedule] = await getSchedules();
    const laterExpected = {
      ...later,
      id: laterSchedule.id,
      oneOff: false,
      blocks: [{ ...later.blocks[0], lessonNumber: 1 }],
    };
    const laterBody: unknown = laterResponse.body;
    expect(laterBody).toEqual([laterExpected]);
    const laterBlocks = await getBlocks(laterSchedule.id);

    const replacements = [
      [lesson('09:00', '09:40'), lesson('09:40', '10:20')],
      [lesson('10:00', '10:40'), lesson('10:40', '11:20')],
    ];
    const updated = replacements.map((replacement) => ({
      ...schedule,
      blocks: replacement.map((block, index) => ({
        ...block,
        lessonNumber: index + 1,
      })),
    }));
    await runInLockQueue(
      db,
      lockAcademicYear(academicYearId),
      replacements.map((blocks, index) =>
        put([{ ...day, blocks }])
          .expect('Content-Type', /json/)
          .expect(200, [updated[index]]),
      ),
    );
    await get().expect(200, [updated[1], laterExpected]);
    expect(await getSchedules()).toEqual([schedule, laterSchedule]);
    expect(await getBlocks(id)).toEqual([
      {
        position: 1,
        type: 'lesson',
        startTime: '10:00:00',
        endTime: '10:40:00',
      },
      {
        position: 2,
        type: 'lesson',
        startTime: '10:40:00',
        endTime: '11:20:00',
      },
    ]);

    await remove(id).expect(204, '');
    expect(await getSchedules()).toEqual([laterSchedule]);
    expect(await getBlocks(id)).toEqual([]);
    expect(await getBlocks(laterSchedule.id)).toEqual(laterBlocks);
  }, 10_000);

  it('не сохраняет звонки, если во время ожидания записи завучу заблокировали вход', async () => {
    onTestFinished(clearClassSchedules);
    const before = await getSchedules();
    const denied = await runAfterLoginBlock(
      db,
      lockAcademicYear(academicYearId),
      users.deputy.id,
      users.director.id,
      put([dayFor(classId)]).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getSchedules()).toEqual(before);
  }, 10_000);

  it('требует JWT и роль завуча на каждом маршруте', async () => {
    onTestFinished(clearClassSchedules);
    const day = dayFor(classId);
    await put([day]).expect(200);
    const schedules = await getSchedules();
    const [{ id }] = schedules;
    const blocks = await getBlocks(id);
    const requests = () => [
      http().get('/bell-times').query({ academicYearId, classId }),
      http()
        .put('/bell-times')
        .send({
          academicYearId,
          days: [{ ...day, blocks: [lesson('09:00', '09:40')] }],
        }),
      http()
        .post('/bell-times/shorten')
        .send({
          academicYearId,
          date: '2086-09-02',
          classIds: [classId],
          lessonMinutes: 30,
          keepLunchTime: false,
        }),
      http()
        .post('/bell-times/copy')
        .send({
          sourceId: id,
          academicYearId,
          classIds: [classId],
          weekdays: ['monday'],
          effectiveFrom: '2086-09-01',
        }),
      http().delete(`/bell-times/${id}`),
    ];
    for (const req of requests()) {
      await req.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const role of ['teacher', 'director', 'admin'] as const) {
      for (const req of requests()) {
        await req.set('Authorization', auth(role)).expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
    }
    expect(await getSchedules()).toEqual(schedules);
    expect(await getBlocks(id)).toEqual(blocks);

    const adminId = users.admin.id;
    await db.insert(users_roles).values({ user_id: adminId, role: 'deputy' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, adminId), eq(users_roles.role, 'deputy')),
        );
    });
    await http()
      .get('/bell-times')
      .query({ academicYearId, classId })
      .set('Authorization', auth('admin'))
      .expect(200, [
        { ...schedules[0], blocks: [{ ...day.blocks[0], lessonNumber: 1 }] },
      ]);
  });

  it('читает архив, копирует его шаблон без записи и запрещает менять закрытый год', async () => {
    const day = dayFor(closedClassId, '2085-09-01');
    const [{ id }] = await db
      .insert(bell_schedules)
      .values({
        class_id: day.classId,
        weekday: day.weekday,
        effective_from: day.effectiveFrom,
      })
      .returning({ id: bell_schedules.id });
    const [block] = day.blocks;
    await db.insert(bell_blocks).values({
      schedule_id: id,
      position: 1,
      type: block.type,
      start_time: block.startTime,
      end_time: block.endTime,
    });
    const archived = {
      ...day,
      id,
      oneOff: false,
      blocks: [{ ...block, lessonNumber: 1 }],
    };
    await get({ academicYearId: closedYearId }).expect(200, [archived]);

    const targetClasses = [classId, previewClassId];
    const before = await Promise.all(targetClasses.map(getSchedules));
    const effectiveFrom = '2086-09-01';
    await http()
      .post('/bell-times/copy')
      .set('Authorization', auth())
      .send({
        sourceId: id,
        academicYearId,
        classIds: [previewClassId, classId],
        weekdays: ['tuesday', 'monday'],
        effectiveFrom,
      })
      .expect(200, {
        academicYearId,
        days: targetClasses.flatMap((classId) =>
          ['monday', 'tuesday'].map((weekday) => ({
            classId,
            weekday,
            effectiveFrom,
            oneOff: false,
            blocks: day.blocks,
          })),
        ),
      });
    expect(await Promise.all(targetClasses.map(getSchedules))).toEqual(before);

    for (const req of [
      put([{ ...day, blocks: [lesson('10:00', '10:40')] }], closedYearId),
      shorten({
        academicYearId: closedYearId,
        date: day.effectiveFrom,
        classIds: [closedClassId],
        lessonMinutes: 30,
        keepLunchTime: false,
      }),
      remove(id),
    ]) {
      await req.expect(409, {
        statusCode: 409,
        message: 'Нельзя изменять звонки закрытого учебного года',
        error: 'Conflict',
      });
    }
    await get({ academicYearId: closedYearId }).expect(200, [archived]);
  });

  it('возвращает 404 для отсутствующих года, класса и сетки', async () => {
    for (const req of [
      get({ academicYearId: missingId }),
      put([dayFor(classId)], missingId),
    ]) {
      await req.expect(404, {
        statusCode: 404,
        message: 'Учебный год не найден',
        error: 'Not Found',
      });
    }
    await put([dayFor(closedClassId)]).expect(404, {
      statusCode: 404,
      message: 'Класс не найден',
      error: 'Not Found',
    });
    await remove(missingId).expect(404, {
      statusCode: 404,
      message: 'Расписание звонков не найдено',
      error: 'Not Found',
    });
    expect(await getSchedules(closedClassId)).not.toContainEqual(
      expect.objectContaining({ effectiveFrom: '2086-09-02' }),
    );
  });

  it('отклоняет неверный формат и границы времени, пустые и слишком длинные массивы, null и лишние поля', async () => {
    const day = dayFor(classId);
    for (const days of [
      [],
      [day, day],
      Array.from({ length: 56 }, () => day),
      [{ ...day, blocks: [] }],
      [{ ...day, blocks: Array.from({ length: 101 }, () => day.blocks[0]) }],
      [{ ...day, oneOff: null }],
      [{ ...day, blocks: [{ ...day.blocks[0], lessonNumber: 1 }] }],
    ]) {
      await put(days).expect(400);
    }
    for (const endTime of ['24:00', '23:60', '9:10', '09:10:00']) {
      await put([{ ...day, blocks: [lesson('08:30', endTime)] }]).expect(400, {
        statusCode: 400,
        message: [
          'days.0.blocks.0.endTime must match /^(?:[01]\\d|2[0-3]):[0-5]\\d$/ regular expression',
        ],
        error: 'Bad Request',
      });
    }
    expect(await getSchedules()).toEqual([]);
  });

  it.each([
    [
      { blocks: [lesson('09:10', '09:10')] },
      'Начало блока должно быть раньше окончания',
    ],
    [
      { blocks: [lesson('08:30', '09:10'), lesson('09:11', '09:51')] },
      'Укажите перемену между блоками расписания',
    ],
    [
      { effectiveFrom: '2086-09-03', oneOff: true },
      'День недели не совпадает с датой разового расписания',
    ],
    [
      { effectiveFrom: '2086-08-31' },
      'Дата должна входить в границы учебного года',
    ],
    [
      { effectiveFrom: '2087-09-01' },
      'Дата должна входить в границы учебного года',
    ],
    [
      { effectiveFrom: '2087-02-29' },
      'Указана несуществующая календарная дата',
    ],
    [
      { blocks: [{ type: 'break', startTime: '08:30', endTime: '09:10' }] },
      'Добавьте хотя бы один урок или дополнительное занятие',
    ],
    [
      {
        blocks: [
          lesson('08:30', '09:10'),
          { type: 'lunch', startTime: '09:10', endTime: '09:30' },
          { type: 'lunch', startTime: '09:30', endTime: '09:50' },
        ],
      },
      'В расписании может быть только один обед',
    ],
    [
      {
        blocks: Array.from({ length: 11 }, (_, i) =>
          lesson(`08:${20 + i}`, `08:${21 + i}`),
        ),
      },
      'В расписании не может быть больше 10 уроков',
    ],
  ] as const)(
    'отклоняет изменение %j, сохраняет пустую сетку',
    async (changes, message) => {
      await put([{ ...dayFor(classId), ...changes }]).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
      expect(await getSchedules()).toEqual([]);
    },
  );

  it('принимает пакет из 55 сеток по 100 блоков, включая границы года и суток', async () => {
    onTestFinished(clearClassSchedules);
    const time = (i: number) =>
      new Date(i * 600_000).toISOString().slice(11, 16);
    const blocks = Array.from({ length: 100 }, (_, i) => ({
      type: i % 2 === 0 ? 'extra' : 'break',
      startTime: time(i),
      endTime: i === 99 ? '23:59' : time(i + 1),
    }));
    const days = Array.from({ length: 55 }, (_, i) => ({
      classId,
      weekday: 'monday',
      effectiveFrom:
        i === 54
          ? '2087-08-31'
          : new Date(Date.UTC(2086, 8, 1 + i)).toISOString().slice(0, 10),
      blocks,
    }));
    // Такой пакет превышает стандартные 100 КБ JSON в Express.
    const response = await put(days).expect(200);
    const schedules = await getSchedules();
    expect(schedules.map((row) => row.effectiveFrom)).toEqual(
      days.map((day) => day.effectiveFrom),
    );
    const expectedBlocks = blocks.map((block) => ({
      ...block,
      lessonNumber: null,
    }));
    const body: unknown = response.body;
    expect(body).toEqual(
      schedules.map((schedule) => ({ ...schedule, blocks: expectedBlocks })),
    );
  });

  it('выбирает вступившую версию отдельно для каждого класса и учитывает разовую сетку и календарь', async () => {
    const first = dayFor(juniorClassId, '2087-09-01', 'tuesday');
    const next = {
      ...first,
      effectiveFrom: '2087-09-16',
      blocks: [lesson('09:00', '09:40')],
    };
    const oneOff = {
      ...next,
      oneOff: true,
      blocks: [lesson('09:30', '10:10')],
    };
    const senior = {
      ...first,
      classId: seniorClassId,
      blocks: [lesson('10:00', '10:40')],
    };
    const response = await put(
      [senior, oneOff, next, first],
      versionYearId,
    ).expect(200);
    const [firstRow, nextRow, oneOffRow] = await getSchedules(juniorClassId);
    const [seniorRow] = await getSchedules(seniorClassId);
    const withLessonNumber = (row: typeof firstRow, day: typeof first) => ({
      id: row.id,
      oneOff: false,
      ...day,
      blocks: [{ ...day.blocks[0], lessonNumber: 1 }],
    });
    const base = withLessonNumber(firstRow, first);
    const revised = withLessonNumber(nextRow, next);
    const special = withLessonNumber(oneOffRow, oneOff);
    const otherClass = withLessonNumber(seniorRow, senior);
    const allVersions = [base, revised, special, otherClass];
    const body: unknown = response.body;
    expect(body).toEqual(allVersions);

    await get({ academicYearId: versionYearId }).expect(200, allVersions);
    await get({ academicYearId: versionYearId, date: '2087-09-09' }).expect(
      200,
      [base, otherClass],
    );
    await shorten({
      academicYearId: versionYearId,
      date: '2087-09-10',
      classIds: [juniorClassId],
      lessonMinutes: 30,
      keepLunchTime: false,
    }).expect(404, {
      statusCode: 404,
      message: 'Для выбранных классов не найдены звонки на эту дату',
      error: 'Not Found',
    });
    await get({ academicYearId: versionYearId, date: '2087-09-16' }).expect(
      200,
      [special, otherClass],
    );
    await get({
      academicYearId: versionYearId,
      date: '2087-09-23',
      classId: juniorClassId,
    }).expect(200, [revised]);
    const date = '2087-09-30';
    const query = { academicYearId: versionYearId, date };
    await get(query).expect(200, [revised, otherClass]);
    const holiday = {
      academicYearId: versionYearId,
      type: 'holiday',
      name: 'День школы',
      startDate: date,
      endDate: date,
    };
    const created = await http()
      .post('/school-breaks')
      .set('Authorization', auth())
      .send(holiday)
      .expect(201);
    const [row] = await db
      .select({ id: school_breaks.id })
      .from(school_breaks)
      .where(eq(school_breaks.academic_year_id, versionYearId));
    const holidayBody: unknown = created.body;
    expect(holidayBody).toEqual({ id: row.id, ...holiday });
    await get(query).expect(200, []);
    await shorten({
      ...query,
      classIds: [juniorClassId],
      lessonMinutes: 30,
      keepLunchTime: false,
    }).expect(400, {
      statusCode: 400,
      message: 'Выбранная дата не является учебным днём',
      error: 'Bad Request',
    });
    await http()
      .delete(`/school-breaks/${row.id}`)
      .set('Authorization', auth())
      .expect(204, '');
    await get(query).expect(200, [revised, otherClass]);
    await get({ academicYearId: versionYearId }).expect(200, allVersions);
  });

  it('сдвигает обед в предпросмотре без записи и принимает его ответ в PUT', async () => {
    const day = dayFor(previewClassId);
    const lunch = { type: 'lunch', startTime: '09:10', endTime: '09:30' };
    await put([{ ...day, blocks: [...day.blocks, lunch] }]).expect(200);
    const before = await getSchedules(previewClassId);
    const existingBlocks = await getBlocks(before[0].id);
    const previewDay = {
      ...day,
      oneOff: true,
      blocks: [
        lesson('08:30', '09:00'),
        { ...lunch, startTime: '09:00', endTime: '09:20' },
      ],
    };
    const preview = await shorten({
      academicYearId,
      date: day.effectiveFrom,
      classIds: [previewClassId],
      lessonMinutes: 30,
      keepLunchTime: false,
    }).expect(200, { academicYearId, days: [previewDay] });
    expect(await getSchedules(previewClassId)).toEqual(before);
    expect(await getBlocks(before[0].id)).toEqual(existingBlocks);

    const saved = await http()
      .put('/bell-times')
      .set('Authorization', auth())
      .type('json')
      .send(preview.text)
      .expect(200);
    const [weekly, override] = await getSchedules(previewClassId);
    expect(weekly).toEqual(before[0]);
    const expected = [
      {
        ...previewDay,
        id: override.id,
        blocks: [
          { ...previewDay.blocks[0], lessonNumber: 1 },
          { ...previewDay.blocks[1], lessonNumber: null },
        ],
      },
    ];
    const body: unknown = saved.body;
    expect(body).toEqual(expected);
    await get({ classId: previewClassId, date: day.effectiveFrom }).expect(
      200,
      expected,
    );
    await remove(override.id).expect(204, '');
    await get({ classId: previewClassId, date: day.effectiveFrom }).expect(
      200,
      [
        {
          ...weekly,
          blocks: [
            { ...day.blocks[0], lessonNumber: 1 },
            { ...lunch, lessonNumber: null },
          ],
        },
      ],
    );
  });

  it('применяет CHECK к строкам, записанным напрямую в PostgreSQL', async () => {
    const day = dayFor(atomicClassId, '2086-09-03');
    const values = {
      class_id: day.classId,
      weekday: day.weekday,
      effective_from: day.effectiveFrom,
    };
    await expect(
      db.insert(bell_schedules).values({ ...values, one_off: true }),
    ).rejects.toMatchObject({
      cause: {
        code: '23514',
        constraint: 'bell_schedules_one_off_weekday_matches_date',
      },
    });
    await expect(
      db.insert(bell_schedules).values({ ...values, weekday: 'saturday' }),
    ).rejects.toMatchObject({
      cause: {
        code: '23514',
        constraint: 'bell_schedules_weekday_school_days',
      },
    });
    const [{ id }] = await db
      .insert(bell_schedules)
      .values(values)
      .returning({ id: bell_schedules.id });
    onTestFinished(async () => {
      await db.delete(bell_schedules).where(eq(bell_schedules.id, id));
    });
    for (const [changes, constraint] of [
      [{ position: 0 }, 'bell_blocks_position_range'],
      [{ end_time: '08:30' }, 'bell_blocks_start_time_less_than_end_time'],
      [{ end_time: '09:10:01' }, 'bell_blocks_time_minute_precision'],
      [{ end_time: '24:00' }, 'bell_blocks_end_time_before_midnight'],
    ] as const) {
      await expect(
        db.insert(bell_blocks).values({
          schedule_id: id,
          position: 1,
          type: 'lesson',
          start_time: '08:30',
          end_time: '09:10',
          ...changes,
        }),
      ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
    }
    expect(await getBlocks(id)).toEqual([]);
  });

  it('откатывает замену блоков и новую сетку при ошибке вставки в PostgreSQL', async () => {
    const day = dayFor(atomicClassId);
    await put([day]).expect(200);
    const before = await getSchedules(atomicClassId);
    const originalBlocks = await getBlocks(before[0].id);

    await rejectTableWrites(
      db,
      bell_blocks,
      'bell_blocks_test_reject_noon',
      eq(bell_blocks.start_time, '12:34'),
    );

    await put([
      { ...day, blocks: [lesson('09:30', '10:10')] },
      {
        ...day,
        effectiveFrom: '2086-09-09',
        blocks: [lesson('12:34', '13:14')],
      },
    ]).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getSchedules(atomicClassId)).toEqual(before);
    expect(await getBlocks(before[0].id)).toEqual(originalBlocks);
  });
});
