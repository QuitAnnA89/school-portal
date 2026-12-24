import { UsersRepository } from '@/features/users/index.js';
import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  users as userRows,
  users_roles,
  type Role,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockAcademicYear,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const startYears = [2026, 2027, 2028, 2029];
const firstDay = '2026-09-01';
const lastDay = '2027-08-31';
const nextFirstDay = '2027-09-01';

const period = (
  classId: string,
  studentId: string,
  startDate = firstDay,
  endDate: string | null = null,
) => ({
  class_id: classId,
  student_id: studentId,
  start_date: startDate,
  end_date: endDate,
});

const openPeriod = (studentId: string, startDate = nextFirstDay) => ({
  id: expect.any(String),
  studentId,
  startDate,
  endDate: null,
});

describe('Перевод при запуске учебного года (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let extraUserIds: string[];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const post = (path: string, body: object, role: Role | null) => {
    const pending = http().post(path).send(body);
    return role === null ? pending : pending.set('Authorization', auth(role));
  };
  const preview = (body: object, role: Role | null = 'deputy') =>
    post('/academic-years/start-next/preview', body, role);
  const start = (body: object, role: Role = 'director') =>
    post('/academic-years/start-next', body, role);
  const correctEnrollment = (
    classId: string,
    enrollmentId: string,
    targetClassId: string,
    expectedYearStatus: 'current' | 'draft',
  ) =>
    http()
      .patch(`/classes/${classId}/students/${enrollmentId}`)
      .set('Authorization', auth('deputy'))
      .send({ targetClassId, expectedYearStatus })
      .expect('Content-Type', /json/);
  const getRoster = (classId: string, date: string) =>
    http()
      .get(`/classes/${classId}/students`)
      .query({ date })
      .set('Authorization', auth('deputy'));
  const getPreview = async (input: { currentYearId: number }) => {
    const { body }: { body: unknown } = await preview(input)
      .expect('Content-Type', /json/)
      .expect(200);
    return body;
  };

  const getYears = () =>
    db
      .select({
        id: academic_years.id,
        startYear: academic_years.start_year,
        maxClassNumber: academic_years.max_class_number,
        status: academic_years.status,
      })
      .from(academic_years)
      .where(inArray(academic_years.start_year, startYears))
      .orderBy(academic_years.start_year);

  const expectStartedYear = async (
    [current, draft]: Awaited<ReturnType<typeof getYears>>,
    body: unknown,
  ) => {
    const years = await getYears();
    expect(years).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current' },
      {
        id: expect.any(Number),
        startYear: draft.startYear + 1,
        maxClassNumber: draft.maxClassNumber,
        status: 'draft',
      },
    ]);
    const { status: _currentStatus, ...startedYear } = years[1];
    const { status: _draftStatus, ...newDraft } = years[2];
    expect(body).toEqual({ current: startedYear, draft: newDraft });
  };

  const seedPair = async (currentLimit = 7, draftLimit = 7) => {
    await db.insert(academic_years).values([
      {
        start_year: startYears[0],
        status: 'current',
        max_class_number: currentLimit,
      },
      {
        start_year: startYears[1],
        status: 'draft',
        max_class_number: draftLimit,
      },
    ]);
    return getYears();
  };

  const addClass = async (yearId: number, classNumber: number) => {
    const [row] = await db
      .insert(classes)
      .values({ academic_year_id: yearId, class_number: classNumber })
      .returning({ id: classes.id });
    return row.id;
  };

  const getPeriods = (classId: string) =>
    db
      .select({
        id: class_students.id,
        studentId: class_students.student_id,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
      })
      .from(class_students)
      .where(eq(class_students.class_id, classId))
      .orderBy(class_students.start_date, class_students.id);

  const seedStudent = async (
    login: string,
    lastName: string,
    middleName: string | null = null,
  ) => {
    const { id } = await app.get(UsersRepository).createWithRoles(
      {
        login: `academic.year.promotion.${login}`,
        password_hash: 'hash',
        name: 'Иван',
        last_name: lastName,
        middle_name: middleName,
      },
      ['student'],
    );
    extraUserIds.push(id);
    return { studentId: id, name: 'Иван', lastName, middleName };
  };

  const seedTransfer = async () => {
    const years = await seedPair();
    const from = await addClass(years[0].id, 2);
    const to = await addClass(years[1].id, 3);
    await db.insert(class_students).values(period(from, users.student.id));
    const input = { currentYearId: years[0].id };
    const previewToken = readPreviewToken(await getPreview(input));
    return { years, from, to, payload: { ...input, previewToken } };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'academic-year-promotion');
  });

  beforeEach(() => {
    extraUserIds = [];
  });

  afterEach(async () => {
    const yearIds = (await getYears()).map(({ id }) => id);
    const classIds = db
      .select({ id: classes.id })
      .from(classes)
      .where(inArray(classes.academic_year_id, yearIds));
    await db
      .delete(class_students)
      .where(inArray(class_students.class_id, classIds));
    await db.delete(classes).where(inArray(classes.academic_year_id, yearIds));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteUsersByIds(db, extraUserIds);
  });

  afterAll(async () => {
    try {
      await deleteTestUsers(db, users);
    } finally {
      await app.close();
    }
  });

  it('после исправления отклоняет старый предпросмотр и переводит обоих учеников из второго класса в третий', async () => {
    const [current, draft] = await seedPair();
    const secondClassId = await addClass(current.id, 2);
    const wrongClassId = await addClass(current.id, 3);
    const thirdClassId = await addClass(draft.id, 3);
    const fourthClassId = await addClass(draft.id, 4);
    const septemberStudent = await seedStudent('september', 'Яковлев', 'Ильич');
    const draftStudent = await seedStudent('draft', 'Иванов');
    const januaryStudent = {
      studentId: users.student.id,
      name: 'Максим',
      lastName: 'Сидоров',
      middleName: null,
    };
    await db
      .insert(class_students)
      .values([
        period(secondClassId, septemberStudent.studentId),
        period(wrongClassId, januaryStudent.studentId, '2027-01-15'),
        period(fourthClassId, draftStudent.studentId, nextFirstDay),
      ]);
    const [septemberPeriod] = await getPeriods(secondClassId);
    const [januaryPeriod] = await getPeriods(wrongClassId);
    const fourthBefore = await getPeriods(fourthClassId);

    const input = { currentYearId: current.id };
    const oldPreview = await getPreview(input);
    const oldToken = readPreviewToken(oldPreview);
    expect(oldPreview).toMatchObject({
      classes: [
        { id: thirdClassId, classNumber: 3, studentCount: 1 },
        { id: fourthClassId, classNumber: 4, studentCount: 2 },
      ],
      transfers: [
        { ...septemberStudent, fromClassNumber: 2, toClassNumber: 3 },
        { ...januaryStudent, fromClassNumber: 3, toClassNumber: 4 },
      ],
    });
    const [, staleStart] = await runInLockQueue(
      db,
      lockAcademicYear(current.id),
      [
        correctEnrollment(
          wrongClassId,
          januaryPeriod.id,
          secondClassId,
          'current',
        ).expect(200, { ...januaryPeriod, classId: secondClassId }),
        start({ ...input, previewToken: oldToken })
          .expect('Content-Type', /json/)
          .expect(409),
      ],
    );
    const previewBody = await getPreview(input);
    const previewToken = readPreviewToken(previewBody);
    expect(previewToken).not.toBe(oldToken);
    expect(previewBody).toEqual({
      ...input,
      draftYearId: draft.id,
      previewToken,
      classes: [
        { id: thirdClassId, classNumber: 3, studentCount: 2 },
        { id: fourthClassId, classNumber: 4, studentCount: 1 },
      ],
      transfers: [
        { ...januaryStudent, fromClassNumber: 2, toClassNumber: 3 },
        { ...septemberStudent, fromClassNumber: 2, toClassNumber: 3 },
      ],
      graduates: [],
      unassigned: [],
    });
    const staleBody: unknown = staleStart.body;
    expect(staleBody).toEqual({
      statusCode: 409,
      message: 'Подтвердите актуальный состав классов',
      error: 'Conflict',
      preview: previewBody,
    });
    expect(await getYears()).toEqual([current, draft]);
    expect(await getPeriods(secondClassId)).toEqual([
      septemberPeriod,
      januaryPeriod,
    ]);
    expect(await getPeriods(wrongClassId)).toEqual([]);
    expect(await getPeriods(thirdClassId)).toEqual([]);
    expect(await getPeriods(fourthClassId)).toEqual(fourthBefore);

    const { body: startedBody }: { body: unknown } = await start({
      ...input,
      previewToken,
    })
      .expect('Content-Type', /json/)
      .expect(200);
    await expectStartedYear([current, draft], startedBody);

    const endDate = lastDay;
    expect(await getPeriods(secondClassId)).toEqual([
      { ...septemberPeriod, endDate },
      { ...januaryPeriod, endDate },
    ]);
    const newPeriods = await getPeriods(thirdClassId);
    expect(newPeriods).toHaveLength(2);
    expect(newPeriods).toEqual(
      expect.arrayContaining([
        openPeriod(septemberStudent.studentId),
        openPeriod(januaryStudent.studentId),
      ]),
    );
    expect(await getPeriods(fourthClassId)).toEqual(fourthBefore);
    await getRoster(secondClassId, endDate).expect(200, [
      { ...januaryStudent, ...januaryPeriod, endDate },
      { ...septemberStudent, ...septemberPeriod, endDate },
    ]);
    const newRoster = await getRoster(thirdClassId, nextFirstDay).expect(200);
    const newRosterBody: unknown = newRoster.body;
    expect(newRosterBody).toEqual([
      expect.objectContaining({ studentId: januaryStudent.studentId }),
      expect.objectContaining({ studentId: septemberStudent.studentId }),
    ]);
  }, 15_000);

  it('отклоняет исправление из формы черновика после запуска этого года', async () => {
    const [current, draft] = await seedPair();
    const from = await addClass(draft.id, 2);
    const to = await addClass(draft.id, 3);
    await db
      .insert(class_students)
      .values(period(from, users.student.id, nextFirstDay));
    const before = await getPeriods(from);
    const [enrollment] = before;
    const input = { currentYearId: current.id };
    const previewToken = readPreviewToken(await getPreview(input));
    const [started] = await runInLockQueue(db, lockAcademicYear(draft.id), [
      start({ ...input, previewToken, confirmedEmptyClassIds: [to] })
        .expect('Content-Type', /json/)
        .expect(200),
      correctEnrollment(from, enrollment.id, to, 'draft').expect(409, {
        statusCode: 409,
        message: 'Зачисление изменилось. Обновите состав класса',
        error: 'Conflict',
      }),
    ]);
    const startedBody: unknown = started.body;
    await expectStartedYear([current, draft], startedBody);
    expect(await getPeriods(from)).toEqual(before);
    expect(await getPeriods(to)).toEqual([]);
  }, 15_000);

  it('проверяет доступ к просмотру и отклоняет неверные поля запуска', async () => {
    const years = await seedPair();
    const input = { currentYearId: years[0].id };
    await preview(input, null).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    for (const role of ['admin', 'teacher', 'parent', 'student'] as const) {
      await preview(input, role).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    await preview({ currentYearId: String(input.currentYearId) }).expect(400);
    await preview({ ...input, confirmedEmptyClassIds: [] }).expect(400);
    const id = 'a1b20000-0000-4000-8000-000000000000';
    for (const invalid of [
      { previewToken: null },
      { previewToken: 'A'.repeat(64) },
      { previewToken: 'a'.repeat(63) },
      { confirmedEmptyClassIds: null },
      { confirmedEmptyClassIds: id },
      { confirmedEmptyClassIds: ['не UUID'] },
      { confirmedEmptyClassIds: [id, id.toUpperCase()] },
    ]) {
      await start({ ...input, ...invalid }).expect(400);
    }
    expect(await getYears()).toEqual(years);

    const adminId = users.admin.id;
    await db.insert(users_roles).values({ user_id: adminId, role: 'deputy' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, adminId), eq(users_roles.role, 'deputy')),
        );
    });
    await preview(input, 'admin').expect(200, await getPreview(input));
    await start(input, 'admin').expect(200);
  });

  it('учитывает предварительный набор, перепроверяет состав и требует подтверждения всех пустых классов', async () => {
    const years = await seedPair();
    const [current, draft] = years;
    const source = await addClass(current.id, 2);
    const third = await addClass(draft.id, 3);
    const first = await addClass(draft.id, 1);
    const fourth = await addClass(draft.id, 4);
    const fifth = await addClass(draft.id, 5);
    const replacement = await seedStudent('replacement', 'Антонов');
    await db.insert(class_students).values(period(source, users.student.id));
    const admitToDraft = async (
      classId: string,
      startDate: string,
      login: string,
      role: 'deputy' | 'director',
    ) => {
      const created = await post(
        '/users/students',
        {
          classId,
          startDate,
          login,
          name: 'Иван',
          lastName: 'Белов',
          password: 'example-password',
        },
        role,
      ).expect(201);
      const body: unknown = created.body;
      if (
        typeof body !== 'object' ||
        body === null ||
        !('id' in body) ||
        typeof body.id !== 'string'
      ) {
        throw new Error('В профиле нет идентификатора ученика');
      }
      extraUserIds.push(body.id);
      return body.id;
    };
    const firstGrader = await admitToDraft(
      first,
      nextFirstDay,
      'draft.first',
      'deputy',
    );
    const lateStudent = await admitToDraft(
      fourth,
      '2027-09-02',
      'draft.later',
      'director',
    );
    const input = { currentYearId: current.id };
    const counts = [
      { id: first, classNumber: 1, studentCount: 1 },
      { id: third, classNumber: 3, studentCount: 1 },
      { id: fourth, classNumber: 4, studentCount: 0 },
      { id: fifth, classNumber: 5, studentCount: 0 },
    ];
    const before = await getPreview(input);
    const previousToken = readPreviewToken(before);
    expect(before).toMatchObject({
      classes: counts,
      transfers: [expect.objectContaining({ studentId: users.student.id })],
    });
    await db
      .update(class_students)
      .set({ student_id: replacement.studentId })
      .where(eq(class_students.class_id, source));

    const draftRows = () =>
      Promise.all([first, third, fourth, fifth].map(getPeriods));
    const periodsBefore = await draftRows();
    expect(periodsBefore).toEqual([
      [openPeriod(firstGrader)],
      [],
      [openPeriod(lateStudent, '2027-09-02')],
      [],
    ]);
    const sourceBefore = await getPeriods(source);
    const updated = await getPreview(input);
    const previewToken = readPreviewToken(updated);
    expect(previewToken).not.toBe(previousToken);
    expect(updated).toEqual({
      ...input,
      draftYearId: draft.id,
      previewToken,
      classes: counts,
      transfers: [{ ...replacement, fromClassNumber: 2, toClassNumber: 3 }],
      graduates: [],
      unassigned: [],
    });
    for (const confirmation of [
      { confirmedEmptyClassIds: [fourth, fifth] },
      { previewToken: previousToken, confirmedEmptyClassIds: [fourth, fifth] },
      { previewToken, confirmedEmptyClassIds: [fourth] },
      { previewToken, confirmedEmptyClassIds: [fourth, first] },
      { previewToken, confirmedEmptyClassIds: [fourth, fifth, first] },
    ]) {
      await start({ ...input, ...confirmation }).expect(409, {
        statusCode: 409,
        message: 'Подтвердите актуальный состав классов',
        error: 'Conflict',
        preview: updated,
      });
    }
    expect(await getYears()).toEqual(years);
    expect(await getPeriods(source)).toEqual(sourceBefore);
    expect(await draftRows()).toEqual(periodsBefore);

    await start({
      ...input,
      previewToken,
      confirmedEmptyClassIds: [fifth.toUpperCase(), fourth.toUpperCase()],
    }).expect(200);
    expect(await draftRows()).toEqual([
      periodsBefore[0],
      [openPeriod(replacement.studentId)],
      periodsBefore[2],
      [],
    ]);
    const classIds = await db
      .select({ id: classes.id })
      .from(classes)
      .where(eq(classes.academic_year_id, draft.id))
      .orderBy(classes.class_number);
    expect(classIds).toEqual(counts.map(({ id }) => ({ id })));
  });

  it('блокирует запуск при пропуске следующего класса, сокращении предела и противоречивых периодах', async () => {
    const years = await seedPair(8, 7);
    const [current, draft] = years;
    const second = await addClass(current.id, 2);
    const third = await addClass(current.id, 3);
    const fourth = await addClass(current.id, 4);
    const eighth = await addClass(current.id, 8);
    const target = await addClass(draft.id, 4);
    const ambiguous = await seedStudent('ambiguous', 'Андреев');
    const conflicting = await seedStudent('conflicting', 'Белов');
    const deleted = await seedStudent('deleted', 'Власов');
    const aboveLimit = await seedStudent('above.limit', 'Яковлев');
    await db
      .update(userRows)
      .set({ deleted_at: new Date() })
      .where(eq(userRows.id, deleted.studentId));
    await db
      .insert(class_students)
      .values([
        period(second, users.student.id),
        period(third, ambiguous.studentId),
        period(fourth, ambiguous.studentId, '2027-01-15'),
        period(third, conflicting.studentId),
        period(target, conflicting.studentId, '2027-09-02'),
        period(third, deleted.studentId),
        period(third, users.teacher.id),
        period(eighth, aboveLimit.studentId),
      ]);
    const getAllPeriods = () =>
      Promise.all([second, third, fourth, eighth, target].map(getPeriods));
    const periods = await getAllPeriods();
    const input = { currentYearId: current.id };
    const body = await getPreview(input);
    expect(body).toEqual({
      ...input,
      draftYearId: draft.id,
      previewToken: readPreviewToken(body),
      classes: [{ id: target, classNumber: 4, studentCount: 0 }],
      transfers: [],
      graduates: [],
      unassigned: [
        {
          studentId: users.student.id,
          name: 'Максим',
          lastName: 'Сидоров',
          middleName: null,
          fromClassNumber: 2,
        },
        { ...ambiguous, fromClassNumber: 3 },
        { ...conflicting, fromClassNumber: 3 },
        { ...deleted, fromClassNumber: 3 },
        {
          studentId: users.teacher.id,
          name: 'Анна',
          lastName: 'Иванова',
          middleName: 'Сергеевна',
          fromClassNumber: 3,
        },
        { ...aboveLimit, fromClassNumber: 8 },
      ],
    });
    await start(input).expect(409, {
      statusCode: 409,
      message: 'Не для всех учеников определён следующий класс',
      error: 'Conflict',
      preview: body,
    });
    expect(await getYears()).toEqual(years);
    expect(await getAllPeriods()).toEqual(periods);
  });

  it('переводит седьмой класс при расширении до восьми и выпускает после восьмого', async () => {
    const [current, draft] = await seedPair(7, 8);
    const seventh = await addClass(current.id, 7);
    const eighth = await addClass(draft.id, 8);
    const continuing = await seedStudent('continuing', 'Антонов');
    await db
      .insert(class_students)
      .values([
        period(seventh, users.student.id, firstDay, '2027-08-30'),
        period(seventh, continuing.studentId, '2027-01-15', lastDay),
      ]);
    const oldPeriods = await getPeriods(seventh);
    const expansion = { currentYearId: current.id };
    const plan = await getPreview(expansion);
    const previewToken = readPreviewToken(plan);
    expect(plan).toMatchObject({
      classes: [{ id: eighth, classNumber: 8, studentCount: 1 }],
      transfers: [{ ...continuing, fromClassNumber: 7, toClassNumber: 8 }],
      graduates: [],
      unassigned: [],
    });
    await start({ ...expansion, previewToken }).expect(200);
    const newPeriods = await getPeriods(eighth);
    expect(newPeriods).toEqual([openPeriod(continuing.studentId)]);
    const [newPeriod] = newPeriods;

    const graduation = { currentYearId: draft.id };
    const graduationPlan = await getPreview(graduation);
    const graduationToken = readPreviewToken(graduationPlan);
    expect(graduationPlan).toMatchObject({
      classes: [],
      transfers: [],
      graduates: [{ ...continuing, fromClassNumber: 8 }],
      unassigned: [],
    });
    await start({ ...graduation, previewToken: graduationToken }).expect(200);
    expect(await getPeriods(seventh)).toEqual(oldPeriods);
    expect(await getPeriods(eighth)).toEqual([
      { ...newPeriod, endDate: '2028-08-31' },
    ]);
    const history = await db
      .select({ id: class_students.id })
      .from(class_students)
      .where(eq(class_students.student_id, continuing.studentId));
    expect(history).toHaveLength(2);
  });

  it('проверяет роль после ожидания и создаёт перевод один раз для очереди запуска', async () => {
    const {
      years: [current, draft],
      from,
      to,
      payload,
    } = await seedTransfer();
    const deputyId = users.deputy.id;
    onTestFinished(async () => {
      await db
        .insert(users_roles)
        .values({ user_id: deputyId, role: 'deputy' })
        .onConflictDoNothing();
    });
    const [denied, started, repeated] = await runInLockQueue(
      db,
      async (tx) => {
        await lockAcademicYear(current.id)(tx);
        // Guard ещё видит роль, пока запросы ожидают освобождения строки года.
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, deputyId),
              eq(users_roles.role, 'deputy'),
            ),
          );
      },
      [
        start(payload, 'deputy').expect('Content-Type', /json/).expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        }),
        start(payload).expect('Content-Type', /json/).expect(200),
        start(payload).expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message: 'Указанный учебный год больше не текущий',
          error: 'Conflict',
        }),
      ],
    );
    for (const response of [denied, started, repeated]) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    const after = await getYears();
    expect(after.map(({ status }) => status)).toEqual([
      'closed',
      'current',
      'draft',
    ]);
    const { body }: { body: unknown } = started;
    expect(body).toEqual({
      current: {
        id: draft.id,
        startYear: draft.startYear,
        maxClassNumber: draft.maxClassNumber,
      },
      draft: {
        id: after[2].id,
        startYear: startYears[2],
        maxClassNumber: draft.maxClassNumber,
      },
    });
    expect(await getPeriods(from)).toEqual([
      {
        id: expect.any(String),
        studentId: users.student.id,
        startDate: firstDay,
        endDate: lastDay,
      },
    ]);
    expect(await getPeriods(to)).toEqual([openPeriod(users.student.id)]);
  }, 15_000);

  it('учитывает зачисление, которое завершилось за время ожидания запуска', async () => {
    const { years, from, to, payload } = await seedTransfer();
    const { studentId } = await seedStudent('waiting', 'Волков');
    const startDate = '2027-01-15';
    const [enrolled, blocked] = await runInLockQueue(
      db,
      lockAcademicYear(payload.currentYearId),
      [
        post(`/classes/${from}/students`, { studentId, startDate }, 'deputy')
          .expect('Content-Type', /json/)
          .expect(201),
        start(payload).expect('Content-Type', /json/).expect(409),
      ],
    );
    const source = await getPeriods(from);
    expect(source).toEqual([
      openPeriod(users.student.id, firstDay),
      openPeriod(studentId, startDate),
    ]);
    const created: unknown = enrolled.body;
    expect(created).toEqual({ classId: from, ...source[1] });
    const updated = await getPreview({ currentYearId: payload.currentYearId });
    expect(updated).toMatchObject({
      transfers: [{ studentId }, { studentId: users.student.id }],
    });
    const error: unknown = blocked.body;
    expect(error).toEqual({
      statusCode: 409,
      message: 'Подтвердите актуальный состав классов',
      error: 'Conflict',
      preview: updated,
    });
    expect(await getYears()).toEqual(years);
    expect(await getPeriods(to)).toEqual([]);
  }, 15_000);

  it('откатывает периоды и статусы при ошибке создания нового черновика', async () => {
    const { years, from, to, payload } = await seedTransfer();
    const source = await getPeriods(from);
    await rejectTableWrites(
      db,
      academic_years,
      'reject_promotion_new_draft',
      sql`${academic_years.start_year} = ${startYears[2]}`,
    );
    await start(payload).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getYears()).toEqual(years);
    expect(await getPeriods(from)).toEqual(source);
    expect(await getPeriods(to)).toEqual([]);
  });
});
