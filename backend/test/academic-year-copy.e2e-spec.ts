import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  bell_blocks,
  bell_schedules,
  classes,
  class_subjects,
  type Role,
  school_breaks,
  subjects,
  terms,
  users as userRows,
  users_roles,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockAcademicYear,
  lockTable,
  lockUsers,
  readPreviewToken,
  rejectTableWrites,
  runAfterLoginBlock,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const sourceStartYear = 2039;
const targetStartYear = 2044;
const missingId = 2_147_483_647;
const subjectName = 'Математика для копирования';

describe('Копирование учебного года (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let sourceYearId: number;
  let targetYearId: number;
  let currentYearId: number;
  let unselectedClassId: string;
  let subjectId: number;
  let inactiveTeacherId: string;
  let otherSubjectIds: number[];

  const post = (
    body: object,
    {
      preview = false,
      role = 'deputy',
      yearId = targetYearId,
    }: {
      preview?: boolean;
      role?: Role | null;
      yearId?: number;
    } = {},
  ) => {
    const pending = request(app.getHttpServer())
      .post(`/academic-years/${yearId}/copy${preview ? '/preview' : ''}`)
      .send(body);
    return role
      ? pending.set('Authorization', `Bearer ${users[role].accessToken}`)
      : pending;
  };

  const previewTokenFor = async (input: object, role: Role = 'deputy') => {
    const response = await post(input, { preview: true, role }).expect(200);
    return readPreviewToken(response.body);
  };

  const addClass = async (
    yearId: number,
    classNumber: number,
    homeroomTeacherId?: string,
  ) => {
    const [row] = await db
      .insert(classes)
      .values({
        academic_year_id: yearId,
        class_number: classNumber,
        homeroom_teacher_id: homeroomTeacherId,
      })
      .returning({ id: classes.id });
    return row.id;
  };

  const getClasses = (yearId: number) =>
    db
      .select()
      .from(classes)
      .where(eq(classes.academic_year_id, yearId))
      .orderBy(classes.class_number);

  const getTargetTerms = () =>
    db
      .select()
      .from(terms)
      .where(eq(terms.academic_year_id, targetYearId))
      .orderBy(terms.number);

  const clearCopiedCalendar = async () => {
    await db
      .delete(school_breaks)
      .where(
        inArray(school_breaks.academic_year_id, [sourceYearId, targetYearId]),
      );
    await db.delete(terms).where(eq(terms.academic_year_id, targetYearId));
  };

  const getAssignments = (classId: string) =>
    db
      .select()
      .from(class_subjects)
      .where(eq(class_subjects.class_id, classId))
      .orderBy(class_subjects.subject_id);

  const getSchedules = (classId: string) =>
    db
      .select()
      .from(bell_schedules)
      .where(eq(bell_schedules.class_id, classId))
      .orderBy(bell_schedules.id);

  const addSchedule = async (
    classId: string,
    weekday: Weekday,
    effectiveFrom: string,
    startTime: string,
    oneOff = false,
  ) => {
    const [schedule] = await db
      .insert(bell_schedules)
      .values({
        class_id: classId,
        weekday,
        effective_from: effectiveFrom,
        one_off: oneOff,
      })
      .returning({ id: bell_schedules.id });
    await db.insert(bell_blocks).values({
      schedule_id: schedule.id,
      position: 1,
      type: 'lesson',
      start_time: startTime,
      end_time: `${startTime.slice(0, 2)}:40`,
    });
    return schedule.id;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'academic-year-copy');
    const [source, target, current] = await db
      .insert(academic_years)
      .values([
        { start_year: sourceStartYear, status: 'closed', max_class_number: 9 },
        { start_year: targetStartYear, status: 'draft' },
        { start_year: 2043, status: 'current' },
      ])
      .returning({ id: academic_years.id });
    sourceYearId = source.id;
    targetYearId = target.id;
    currentYearId = current.id;
    unselectedClassId = await addClass(targetYearId, 6);

    await db.insert(terms).values([
      {
        academic_year_id: sourceYearId,
        number: 1,
        start_date: '2039-09-01',
        end_date: '2039-11-30',
      },
      {
        academic_year_id: sourceYearId,
        number: 2,
        start_date: '2039-12-01',
        end_date: '2040-02-29',
      },
      {
        academic_year_id: sourceYearId,
        number: 3,
        start_date: '2040-03-01',
        end_date: '2040-05-31',
      },
    ]);

    const [subject, ...others] = await db
      .insert(subjects)
      .values([
        { name: subjectName },
        { name: 'Физика для копирования' },
        { name: 'Химия для копирования' },
        { name: 'История для копирования' },
      ])
      .returning({ id: subjects.id });
    subjectId = subject.id;
    otherSubjectIds = others.map(({ id }) => id);
    const inactiveTeacher = await app.get(UsersRepository).createWithRoles(
      {
        email: 'inactive-teacher-academic-year-copy@school.test',
        password_hash: 'hash',
        last_name: 'Петров',
        name: 'Иван',
      },
      ['teacher'],
    );
    inactiveTeacherId = inactiveTeacher.id;
    await db
      .update(userRows)
      .set({ deleted_at: new Date() })
      .where(eq(userRows.id, inactiveTeacherId));
  });

  afterAll(async () => {
    const yearIds = [sourceYearId, targetYearId, currentYearId];
    const classIds = (await Promise.all(yearIds.map(getClasses)))
      .flat()
      .map(({ id }) => id);
    await db
      .delete(bell_schedules)
      .where(inArray(bell_schedules.class_id, classIds));
    await db
      .delete(class_subjects)
      .where(inArray(class_subjects.class_id, classIds));
    await db.delete(classes).where(inArray(classes.id, classIds));
    await db.delete(terms).where(inArray(terms.academic_year_id, yearIds));
    await db
      .delete(school_breaks)
      .where(inArray(school_breaks.academic_year_id, yearIds));
    await db
      .delete(subjects)
      .where(inArray(subjects.id, [subjectId, ...otherSubjectIds]));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteUsersByIds(db, [inactiveTeacherId]);
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('показывает изменения без записи и копирует предмет с учителем в новый класс того же номера', async () => {
    const sourceClassId = await addClass(sourceYearId, 5, users.teacher.id);
    await db.insert(class_subjects).values({
      class_id: sourceClassId,
      subject_id: subjectId,
      lessons_per_week: 4,
      teacher_id: users.teacher.id,
    });
    const sourceAssignments = await getAssignments(sourceClassId);
    const targetClasses = await getClasses(targetYearId);
    const input = {
      sourceYearId,
      classNumbers: [5],
      classes: true,
      subjects: true,
      teachers: true,
    };

    const preview = await post(input, { preview: true }).expect(200);
    const body: unknown = preview.body;
    const previewToken = readPreviewToken(body);
    const expected = {
      previewToken,
      mode: 'merge',
      sourceYearId,
      targetYearId,
      changes: {
        classes: [5],
        subjects: [
          {
            classNumber: 5,
            subjectId,
            name: subjectName,
            before: null,
            after: { lessonsPerWeek: 4, teacherId: users.teacher.id },
          },
        ],
        terms: [],
        schoolBreaks: { add: [], remove: [] },
        bellTimes: [],
        warnings: [],
        conflicts: [],
      },
    };
    expect(body).toEqual(expected);
    expect(await getClasses(targetYearId)).toEqual(targetClasses);

    await post({ ...input, previewToken, mode: 'replace' }).expect(409, {
      statusCode: 409,
      message: 'Данные изменились. Повторите предварительный просмотр',
      error: 'Conflict',
    });
    expect(await getClasses(targetYearId)).toEqual(targetClasses);

    await post({ ...input, previewToken }).expect(200, expected);

    const created = (await getClasses(targetYearId)).filter(
      ({ class_number }) => class_number === 5,
    );
    expect(created).toMatchObject([
      { class_number: 5, homeroom_teacher_id: null },
    ]);
    expect(await getAssignments(created[0].id)).toMatchObject([
      {
        subject_id: subjectId,
        lessons_per_week: 4,
        teacher_id: users.teacher.id,
        deleted_at: null,
      },
    ]);
    expect(await getAssignments(sourceClassId)).toEqual(sourceAssignments);
  });

  it('дополняет предметы из текущего года и заменяет их только в выбранном классе', async () => {
    const [removedSubjectId, extraSubjectId, inactiveSubjectId] =
      otherSubjectIds;
    const source = await addClass(currentYearId, 4);
    const target = await addClass(targetYearId, 4, users.teacher.id);
    const removedAt = new Date('2043-10-01T10:00:00Z');
    await db.insert(class_subjects).values([
      {
        class_id: source,
        subject_id: subjectId,
        lessons_per_week: 4,
        teacher_id: users.teacher.id,
      },
      { class_id: source, subject_id: removedSubjectId, lessons_per_week: 2 },
      {
        class_id: source,
        subject_id: inactiveSubjectId,
        lessons_per_week: 1,
        teacher_id: inactiveTeacherId,
      },
      { class_id: target, subject_id: subjectId, lessons_per_week: 3 },
      {
        class_id: target,
        subject_id: removedSubjectId,
        lessons_per_week: 8,
        deleted_at: removedAt,
      },
      { class_id: target, subject_id: extraSubjectId, lessons_per_week: 2 },
      {
        class_id: unselectedClassId,
        subject_id: extraSubjectId,
        lessons_per_week: 5,
      },
    ]);
    const [existing, removed, extra] = await getAssignments(target);
    const otherAssignments = await getAssignments(unselectedClassId);
    const input = {
      sourceYearId: currentYearId,
      classNumbers: [4],
      subjects: true,
      teachers: true,
    };

    const teachersOnly = { ...input, subjects: false, mode: 'replace' };
    await post(
      {
        ...teachersOnly,
        previewToken: await previewTokenFor(teachersOnly, 'director'),
      },
      { role: 'director' },
    ).expect(200);
    expect(await getAssignments(target)).toMatchObject([
      { id: existing.id, lessons_per_week: 3, teacher_id: users.teacher.id },
      removed,
      extra,
    ]);

    const preview = await post(input, {
      preview: true,
      role: 'director',
    }).expect(200);
    const body: unknown = preview.body;
    expect(body).toMatchObject({
      changes: {
        warnings: [
          '4-й класс, Физика для копирования. Снятый в черновике предмет не восстановлен',
          '4-й класс, История для копирования. Учитель больше не преподаёт, назначение не перенесено',
        ],
        conflicts: [],
      },
    });
    await post(
      { ...input, previewToken: readPreviewToken(body) },
      { role: 'director' },
    ).expect(200);
    expect(await getAssignments(target)).toMatchObject([
      { id: existing.id, lessons_per_week: 3, teacher_id: users.teacher.id },
      removed,
      extra,
      { subject_id: inactiveSubjectId, lessons_per_week: 1, teacher_id: null },
    ]);

    const replace = { ...input, mode: 'replace' };
    const previewToken = await previewTokenFor(replace, 'director');
    await post({ ...replace, previewToken }, { role: 'director' }).expect(200);
    expect(await getAssignments(target)).toMatchObject([
      { id: existing.id, lessons_per_week: 4, teacher_id: users.teacher.id },
      { id: removed.id, lessons_per_week: 2, deleted_at: null },
      { id: extra.id, deleted_at: expect.any(Date) },
      { subject_id: inactiveSubjectId, teacher_id: null },
    ]);
    expect(
      (await getClasses(targetYearId)).find(({ id }) => id === target),
    ).toMatchObject({ homeroom_teacher_id: users.teacher.id });
    expect(await getAssignments(unselectedClassId)).toEqual(otherAssignments);
  });

  it('защищает просмотр и применение от запроса без входа или без нужной роли', async () => {
    const before = await getClasses(targetYearId);
    const input = {
      sourceYearId,
      classNumbers: [5],
      classes: true,
      bellTimes: true,
    };
    for (const preview of [true, false]) {
      const body = preview ? input : { ...input, previewToken: '0'.repeat(64) };
      await post(body, { preview, role: null }).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      await post(body, { preview, role: 'admin' }).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
      await post(body, { preview, role: 'director' }).expect(403, {
        statusCode: 403,
        message: 'Копировать звонки может только завуч',
        error: 'Forbidden',
      });
    }
    expect(await getClasses(targetYearId)).toEqual(before);
  });

  it('отклоняет неверную форму запроса и отсутствующий токен применения', async () => {
    const before = await getClasses(targetYearId);
    const input = { sourceYearId, classNumbers: [5], classes: true };
    for (const changes of [
      { classNumbers: [5, 5] },
      { classNumbers: [12] },
      { homeroomTeachers: true },
      { classes: null },
      { sourceYearId: String(sourceYearId) },
    ]) {
      await post({ ...input, ...changes }, { preview: true }).expect(400);
    }
    await post(input).expect(400);
    await post({ ...input, previewToken: 'invalid' }).expect(400);
    expect(await getClasses(targetYearId)).toEqual(before);
  });

  it('проверяет учебные годы и наличие выбранных классов до построения плана', async () => {
    await addClass(sourceYearId, 8);
    const before = await getClasses(targetYearId);
    const input = { sourceYearId, classNumbers: [8], classes: true };
    await post({ ...input, sourceYearId: missingId }, { preview: true }).expect(
      404,
      {
        statusCode: 404,
        message: 'Учебный год не найден',
        error: 'Not Found',
      },
    );
    await post(input, { preview: true, yearId: missingId }).expect(404, {
      statusCode: 404,
      message: 'Учебный год не найден',
      error: 'Not Found',
    });
    await post(
      { ...input, sourceYearId: targetYearId },
      { preview: true },
    ).expect(400, {
      statusCode: 400,
      message: 'Выберите разные учебные годы',
      error: 'Bad Request',
    });
    await post(input, { preview: true, yearId: currentYearId }).expect(409, {
      statusCode: 409,
      message: 'Копировать настройки можно только в черновик',
      error: 'Conflict',
    });
    await post(input, { preview: true }).expect(409, {
      statusCode: 409,
      message: 'Номер класса превышает выпускной класс черновика',
      error: 'Conflict',
    });
    await post({ sourceYearId }, { preview: true }).expect(400, {
      statusCode: 400,
      message: 'Выберите настройки для копирования',
      error: 'Bad Request',
    });
    await post({ sourceYearId, classes: true }, { preview: true }).expect(400, {
      statusCode: 400,
      message: 'Укажите номера классов для копирования',
      error: 'Bad Request',
    });
    await post({ ...input, classNumbers: [7] }, { preview: true }).expect(400, {
      statusCode: 400,
      message: 'В исходном году нет выбранного класса',
      error: 'Bad Request',
    });
    expect(await getClasses(targetYearId)).toEqual(before);
  });

  it('выбирает версию звонков на дату или последнюю обычную версию каждого дня и сохраняет разовые звонки', async () => {
    const source = await addClass(sourceYearId, 3);
    const target = await addClass(targetYearId, 3);
    await addSchedule(source, 'monday', '2039-09-01', '08:00');
    await addSchedule(source, 'monday', '2039-09-07', '09:00');
    await addSchedule(source, 'monday', '2039-09-12', '11:00', true);
    await addSchedule(source, 'tuesday', '2039-09-01', '07:00');
    const reusedId = await addSchedule(target, 'monday', '2044-09-01', '06:00');
    await addSchedule(target, 'monday', '2044-12-01', '13:00');
    const oneOffId = await addSchedule(
      target,
      'thursday',
      '2044-09-01',
      '12:00',
      true,
    );
    const before = await getSchedules(target);
    const input = {
      sourceYearId,
      classNumbers: [3],
      bellTimes: true,
      mode: 'replace',
    };

    const dated = await post(
      { ...input, bellTimesDate: '2039-09-03' },
      { preview: true },
    ).expect(200);
    const datedBody: unknown = dated.body;
    expect(datedBody).toMatchObject({
      changes: {
        bellTimes: [
          {
            weekday: 'monday',
            after: {
              effectiveFrom: '2044-09-01',
              blocks: [{ startTime: '08:00' }],
            },
          },
          {
            weekday: 'tuesday',
            after: {
              effectiveFrom: '2044-09-01',
              blocks: [{ startTime: '07:00' }],
            },
          },
        ],
      },
    });
    expect(await getSchedules(target)).toEqual(before);

    const previewToken = await previewTokenFor(input);
    await post({ ...input, previewToken }).expect(200);
    const schedules = await getSchedules(target);
    const ordinary = schedules.filter(({ one_off }) => !one_off);
    expect(schedules.filter(({ one_off }) => one_off)).toEqual(
      before.filter(({ id }) => id === oneOffId),
    );
    expect(ordinary).toMatchObject([
      { id: reusedId, weekday: 'monday', effective_from: '2044-09-01' },
      { weekday: 'tuesday', effective_from: '2044-09-01' },
    ]);
    expect(
      await db
        .select()
        .from(bell_blocks)
        .where(
          inArray(
            bell_blocks.schedule_id,
            ordinary.map(({ id }) => id),
          ),
        )
        .orderBy(bell_blocks.schedule_id),
    ).toMatchObject([
      { type: 'lesson', start_time: '09:00:00', end_time: '09:40:00' },
      { type: 'lesson', start_time: '07:00:00', end_time: '07:40:00' },
    ]);
  });

  it('требует исправить 29 февраля перед записью календаря и переносит три триместра вместе', async () => {
    onTestFinished(clearCopiedCalendar);
    const [holiday] = await db
      .insert(school_breaks)
      .values([
        {
          academic_year_id: sourceYearId,
          type: 'holiday',
          name: 'Праздник 29 февраля',
          start_date: '2040-02-29',
          end_date: '2040-02-29',
        },
        {
          academic_year_id: sourceYearId,
          type: 'vacation',
          name: 'Осенние каникулы',
          start_date: '2039-10-25',
          end_date: '2039-10-30',
        },
        {
          academic_year_id: targetYearId,
          type: 'holiday',
          name: 'День школы',
          start_date: '2044-09-11',
          end_date: '2044-09-11',
        },
      ])
      .returning({ id: school_breaks.id });
    const targetBreaks = () =>
      db
        .select()
        .from(school_breaks)
        .where(eq(school_breaks.academic_year_id, targetYearId))
        .orderBy(school_breaks.start_date);
    const before = await targetBreaks();
    const input = { sourceYearId, terms: true, schoolBreaks: true };
    const preview = await post(input, { preview: true }).expect(200);
    const body: unknown = preview.body;
    expect(body).toMatchObject({
      changes: {
        conflicts: [
          '2-й триместр. Проверьте даты 2044-12-01 — 2045-02-29',
          'Праздник 29 февраля. Проверьте даты 2045-02-29 — 2045-02-29',
        ],
      },
    });
    await post({ ...input, previewToken: readPreviewToken(body) }).expect(409, {
      statusCode: 409,
      message: 'Устраните конфликты перед копированием',
      error: 'Conflict',
    });
    expect(await getTargetTerms()).toEqual([]);
    expect(await targetBreaks()).toEqual(before);

    const corrected = {
      ...input,
      termDates: [
        { number: 2, startDate: '2044-12-01', endDate: '2045-02-28' },
      ],
      schoolBreakDates: [
        { id: holiday.id, startDate: '2045-02-28', endDate: '2045-02-28' },
      ],
    };
    const previewToken = await previewTokenFor(corrected);
    await post({ ...corrected, previewToken }).expect(200);
    const copiedTerms = await getTargetTerms();
    const copiedBreaks = await targetBreaks();
    expect(copiedTerms).toMatchObject([
      { number: 1, start_date: '2044-09-01', end_date: '2044-11-30' },
      { number: 2, start_date: '2044-12-01', end_date: '2045-02-28' },
      { number: 3, start_date: '2045-03-01', end_date: '2045-05-31' },
    ]);
    expect(copiedBreaks).toMatchObject([
      before[0],
      {
        type: 'vacation',
        name: 'Осенние каникулы',
        start_date: '2044-10-25',
        end_date: '2044-10-30',
      },
      {
        type: 'holiday',
        name: 'Праздник 29 февраля',
        start_date: '2045-02-28',
        end_date: '2045-02-28',
      },
    ]);

    await db
      .update(terms)
      .set({ end_date: '2044-11-29' })
      .where(eq(terms.id, copiedTerms[0].id));
    const manualTerms = await getTargetTerms();
    const mergeToken = await previewTokenFor(corrected);
    await post({ ...corrected, previewToken: mergeToken }).expect(200);
    expect(await getTargetTerms()).toEqual(manualTerms);
    expect(await targetBreaks()).toEqual(copiedBreaks);

    const replace = { ...corrected, mode: 'replace' };
    const replacePreview = await post(replace, { preview: true }).expect(200);
    const replaceBody: unknown = replacePreview.body;
    expect(replaceBody).toMatchObject({
      changes: {
        schoolBreaks: {
          add: [],
          remove: [{ id: before[0].id, name: 'День школы' }],
        },
      },
    });
    await post({
      ...replace,
      previewToken: readPreviewToken(replaceBody),
    }).expect(200);
    expect(await getTargetTerms()).toMatchObject(
      copiedTerms.map(({ id, end_date }) => ({ id, end_date })),
    );
    expect(await targetBreaks()).toEqual(copiedBreaks.slice(1));
  });

  it('читает согласованные календарь и звонки во время замены данных черновика', async () => {
    const source = await addClass(sourceYearId, 6);
    const classId = unselectedClassId;
    onTestFinished(async () => {
      await db
        .delete(bell_schedules)
        .where(inArray(bell_schedules.class_id, [source, classId]));
      await db.delete(classes).where(eq(classes.id, source));
      await clearCopiedCalendar();
    });

    const date = '2044-09-07';
    const effectiveFrom = '2044-09-01';
    const weekday = 'wednesday';
    const id = await addSchedule(classId, weekday, effectiveFrom, '10:00');
    await addSchedule(source, weekday, '2039-09-01', '08:00');
    await db.insert(terms).values({
      academic_year_id: targetYearId,
      number: 1,
      start_date: effectiveFrom,
      end_date: '2044-11-30',
    });
    const holiday = { type: 'holiday', name: 'Школьный праздник' } as const;
    await db.insert(school_breaks).values({
      academic_year_id: sourceYearId,
      ...holiday,
      start_date: '2039-09-07',
      end_date: '2039-09-07',
    });

    const getBellTimes = () =>
      request(app.getHttpServer())
        .get('/bell-times')
        .auth(users.deputy.accessToken, { type: 'bearer' })
        .query({ academicYearId: targetYearId, date, classId });
    const shorten = () =>
      request(app.getHttpServer())
        .post('/bell-times/shorten')
        .auth(users.deputy.accessToken, { type: 'bearer' })
        .send({
          academicYearId: targetYearId,
          classIds: [classId],
          date,
          lessonMinutes: 30,
          keepLunchTime: false,
        });
    const before = await getBellTimes().expect(200);
    const original: unknown = before.body;
    expect(original).toMatchObject([
      { id, blocks: [{ startTime: '10:00', endTime: '10:40' }] },
    ]);
    const previewShortDay = await shorten().expect(200);
    const originalShortDay: unknown = previewShortDay.body;
    expect(originalShortDay).toMatchObject({
      days: [{ classId, blocks: [{ startTime: '10:00', endTime: '10:30' }] }],
    });

    const input = {
      sourceYearId,
      classNumbers: [6],
      bellTimes: true,
      schoolBreaks: true,
      mode: 'replace',
    };
    const preview = await post(input, { preview: true }).expect(200);
    const body: unknown = preview.body;
    const payload = { ...input, previewToken: readPreviewToken(body) };

    // Копирование первым ждёт блокировку звонков после вставки праздника.
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        CREATE FUNCTION lock_bell_blocks_after_break() RETURNS trigger AS $$
        BEGIN
          LOCK TABLE ${bell_blocks} IN ACCESS EXCLUSIVE MODE;
          RETURN NULL;
        END;
        $$ LANGUAGE plpgsql
      `);
      await tx.execute(sql`
        CREATE TRIGGER lock_bell_blocks_after_break
        AFTER INSERT ON ${school_breaks}
        FOR EACH ROW EXECUTE FUNCTION lock_bell_blocks_after_break()
      `);
    });
    onTestFinished(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`DROP TRIGGER lock_bell_blocks_after_break ON ${school_breaks}`,
        );
        await tx.execute(sql`DROP FUNCTION lock_bell_blocks_after_break()`);
      });
    });

    const [, schedule, shortDay] = await runInLockQueue(
      db,
      lockTable(bell_blocks),
      [
        post(payload).expect('Content-Type', /json/).expect(200, body),
        getBellTimes().expect('Content-Type', /json/).expect(200),
        shorten().expect('Content-Type', /json/),
      ],
    );
    const scheduleBody: unknown = schedule.body;
    const shortDayBody: unknown = shortDay.body;
    expect.soft([original, []]).toContainEqual(scheduleBody);
    if (shortDay.status === 200) {
      expect.soft(shortDayBody).toEqual(originalShortDay);
    } else {
      expect.soft(shortDay.status).toBe(400);
      expect.soft(shortDayBody).toEqual({
        statusCode: 400,
        message: 'Выбранная дата не является учебным днём',
        error: 'Bad Request',
      });
    }

    await getBellTimes().expect(200, []);
    await shorten().expect(400, {
      statusCode: 400,
      message: 'Выбранная дата не является учебным днём',
      error: 'Bad Request',
    });

    expect(
      await db
        .select()
        .from(school_breaks)
        .where(eq(school_breaks.academic_year_id, targetYearId)),
    ).toMatchObject([{ ...holiday, start_date: date, end_date: date }]);
    expect(await getSchedules(classId)).toMatchObject([
      { id, weekday, effective_from: effectiveFrom, one_off: false },
    ]);
    expect(
      await db
        .select()
        .from(bell_blocks)
        .where(eq(bell_blocks.schedule_id, id)),
    ).toMatchObject([
      {
        position: 1,
        type: 'lesson',
        start_time: '08:00:00',
        end_time: '08:40:00',
      },
    ]);
  });

  it.each([
    ['источника', 7, true],
    ['черновика', 6, false],
  ] as const)(
    'отклоняет применение после изменения выбранных данных %s',
    async (_label, classNumber, changeSource) => {
      const source = await addClass(currentYearId, classNumber);
      const target = changeSource
        ? await addClass(targetYearId, classNumber)
        : unselectedClassId;
      await db.insert(class_subjects).values({
        class_id: source,
        subject_id: subjectId,
        lessons_per_week: 4,
      });
      const input = {
        sourceYearId: currentYearId,
        classNumbers: [classNumber],
        subjects: true,
        mode: 'replace',
      };
      const previewToken = await previewTokenFor(input);
      if (changeSource) {
        await db
          .update(class_subjects)
          .set({ lessons_per_week: 5 })
          .where(eq(class_subjects.class_id, source));
      } else {
        await db.insert(class_subjects).values({
          class_id: target,
          subject_id: subjectId,
          lessons_per_week: 2,
        });
      }
      const before = await getAssignments(target);
      await post({ ...input, previewToken }).expect(409, {
        statusCode: 409,
        message: 'Данные изменились. Повторите предварительный просмотр',
        error: 'Conflict',
      });
      expect(await getAssignments(target)).toEqual(before);
    },
  );

  const prepareClassCopy = async () => {
    const classNumber = 1;
    const sourceClassId = await addClass(currentYearId, classNumber);
    const classFilter = or(
      eq(classes.id, sourceClassId),
      and(
        eq(classes.academic_year_id, targetYearId),
        eq(classes.class_number, classNumber),
      ),
    );
    onTestFinished(async () => {
      await db
        .delete(bell_schedules)
        .where(
          inArray(
            bell_schedules.class_id,
            db.select({ id: classes.id }).from(classes).where(classFilter),
          ),
        );
      await db.delete(classes).where(classFilter);
    });
    const input = {
      sourceYearId: currentYearId,
      classNumbers: [classNumber],
      classes: true,
    };
    return { sourceClassId, input };
  };

  it('сохраняет черновик, если во время ожидания копирования завучу заблокировали вход', async () => {
    const { input } = await prepareClassCopy();
    const previewToken = await previewTokenFor(input);
    const before = await getClasses(targetYearId);
    const denied = await runAfterLoginBlock(
      db,
      lockAcademicYear(targetYearId),
      users.deputy.id,
      users.director.id,
      post({ ...input, previewToken }).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getClasses(targetYearId)).toEqual(before);
  }, 10_000);

  it('не копирует классы со звонками, если директор во время ожидания потерял роль завуча', async () => {
    const { sourceClassId, input } = await prepareClassCopy();
    await addSchedule(sourceClassId, 'monday', '2043-09-01', '08:00');
    const actorId = users.director.id;
    const deputyRole = and(
      eq(users_roles.user_id, actorId),
      eq(users_roles.role, 'deputy'),
    );
    await db.insert(users_roles).values({ user_id: actorId, role: 'deputy' });
    onTestFinished(async () => {
      await db.delete(users_roles).where(deputyRole);
    });
    const options = { ...input, bellTimes: true };
    const preview = await post(options, {
      preview: true,
      role: 'director',
    }).expect(200);
    const body: unknown = preview.body;
    expect(body).toMatchObject({
      changes: {
        classes: [1],
        bellTimes: [
          { weekday: 'monday', after: { blocks: [{ startTime: '08:00' }] } },
        ],
      },
    });
    const before = await getClasses(targetYearId);
    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await lockAcademicYear(targetYearId)(tx);
        await lockUsers(actorId)(tx);
        await tx.delete(users_roles).where(deputyRole);
      },
      [
        post(
          { ...options, previewToken: readPreviewToken(body) },
          { role: 'director' },
        )
          .expect('Content-Type', /json/)
          .expect(403, {
            statusCode: 403,
            message: 'Forbidden resource',
            error: 'Forbidden',
          }),
      ],
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getClasses(targetYearId)).toEqual(before);
    expect(
      await db
        .select({ role: users_roles.role })
        .from(users_roles)
        .where(eq(users_roles.user_id, actorId)),
    ).toEqual([{ role: 'director' }]);
  }, 10_000);

  it('применяет план один раз при двух запросах с одним токеном', async () => {
    await addClass(sourceYearId, 2);
    const input = { sourceYearId, classNumbers: [2], classes: true };
    const preview = await post(input, { preview: true }).expect(200);
    const body: unknown = preview.body;
    const payload = { ...input, previewToken: readPreviewToken(body) };
    await runInLockQueue(db, lockAcademicYear(targetYearId), [
      post(payload).expect('Content-Type', /json/).expect(200, body),
      post(payload).expect('Content-Type', /json/).expect(409, {
        statusCode: 409,
        message: 'Данные изменились. Повторите предварительный просмотр',
        error: 'Conflict',
      }),
    ]);
    expect(
      (await getClasses(targetYearId)).filter(
        ({ class_number }) => class_number === 2,
      ),
    ).toMatchObject([{ class_number: 2, homeroom_teacher_id: null }]);
  });

  it('откатывает класс, предмет, триместры и сетку после ошибки записи блоков звонков', async () => {
    const source = await addClass(sourceYearId, 1);
    await db
      .insert(class_subjects)
      .values({ class_id: source, subject_id: subjectId, lessons_per_week: 4 });
    await addSchedule(source, 'monday', '2039-09-01', '08:00');
    const input = {
      sourceYearId,
      classNumbers: [1],
      classes: true,
      subjects: true,
      bellTimes: true,
      terms: true,
      mode: 'replace',
      termDates: [
        { number: 2, startDate: '2044-12-01', endDate: '2045-02-27' },
      ],
    };
    await post({ ...input, classes: false }, { preview: true }).expect(409, {
      statusCode: 409,
      message: 'Создайте недостающие классы или включите их копирование',
      error: 'Conflict',
    });
    const preview = await post(input, { preview: true }).expect(200);
    const body: unknown = preview.body;
    expect(body).toMatchObject({
      changes: {
        conflicts: [],
        terms: expect.arrayContaining([
          expect.objectContaining({
            number: 2,
            after: { startDate: '2044-12-01', endDate: '2045-02-27' },
          }),
        ]),
      },
    });
    const previewToken = readPreviewToken(body);
    const tables = () =>
      Promise.all([
        getClasses(targetYearId),
        getTargetTerms(),
        db.select().from(class_subjects).orderBy(class_subjects.id),
        db.select().from(bell_schedules).orderBy(bell_schedules.id),
        db
          .select()
          .from(bell_blocks)
          .orderBy(bell_blocks.schedule_id, bell_blocks.position),
      ]);
    const before = await tables();
    await rejectTableWrites(
      db,
      bell_blocks,
      'reject_academic_year_copy_bell_blocks',
    );
    await post({ ...input, previewToken }).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await tables()).toEqual(before);
  });
});
