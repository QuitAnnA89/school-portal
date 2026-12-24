import { UsersRepository } from '@/features/users/index.js';
import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  academic_years,
  bell_blocks,
  bell_schedules,
  class_subjects,
  classes,
  type Role,
  school_breaks,
  subjects,
  teacher_working_days,
  terms,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockAcademicYear,
  readPreviewToken,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const startYears = [2092, 2093, 2094];
const subjectName = 'Математика для перехода года';
const teacherName = {
  lastName: 'Иванова',
  name: 'Анна',
  middleName: 'Сергеевна',
};

describe('Переход учебного года (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let colleagueId: string;
  let school: Awaited<ReturnType<typeof configureSchool>>;

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const get = (path: string, role: Role = 'deputy') =>
    http().get(path).set('Authorization', auth(role));
  const post = (path: string, body: object, role: Role = 'deputy') =>
    http().post(path).set('Authorization', auth(role)).send(body);
  const put = (path: string, body: object) =>
    http().put(path).set('Authorization', auth('deputy')).send(body);
  const patch = (path: string, body: object) =>
    http().patch(path).set('Authorization', auth('deputy')).send(body);
  const deleteSchoolBreak = (id: number) =>
    http()
      .delete(`/school-breaks/${id}`)
      .set('Authorization', auth('director'));

  const yearRows = () =>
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

  const classRows = (yearIds: number[]) =>
    db
      .select()
      .from(classes)
      .where(inArray(classes.academic_year_id, yearIds))
      .orderBy(classes.id);

  const snapshot = async (yearId: number) => {
    const classList = await classRows([yearId]);
    const classIds = classList.map(({ id }) => id);
    const [assignments, termRows, breaks, schedules] = await Promise.all([
      db
        .select()
        .from(class_subjects)
        .where(inArray(class_subjects.class_id, classIds))
        .orderBy(class_subjects.id),
      db
        .select()
        .from(terms)
        .where(eq(terms.academic_year_id, yearId))
        .orderBy(terms.number),
      db
        .select()
        .from(school_breaks)
        .where(eq(school_breaks.academic_year_id, yearId))
        .orderBy(school_breaks.id),
      db
        .select()
        .from(bell_schedules)
        .where(inArray(bell_schedules.class_id, classIds))
        .orderBy(bell_schedules.id),
    ]);
    const blocks = await db
      .select()
      .from(bell_blocks)
      .where(
        inArray(
          bell_blocks.schedule_id,
          schedules.map(({ id }) => id),
        ),
      )
      .orderBy(bell_blocks.schedule_id, bell_blocks.position);
    return { classList, assignments, termRows, breaks, schedules, blocks };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'academic-year-transition');
    await db
      .insert(users_roles)
      .values({ user_id: users.teacher.id, role: 'parent' });
    const colleague = await app.get(UsersRepository).createWithRoles(
      {
        email: 'transition-colleague@school.test',
        password_hash: 'hash',
        last_name: 'Петров',
        name: 'Иван',
      },
      ['teacher'],
    );
    colleagueId = colleague.id;
    await db.insert(academic_years).values([
      { start_year: startYears[0], status: 'current' },
      { start_year: startYears[1], status: 'draft', max_class_number: 8 },
    ]);
    school = await configureSchool();
  });

  afterAll(async () => {
    const yearIds = (await yearRows()).map(({ id }) => id);
    const classIds = (await classRows(yearIds)).map(({ id }) => id);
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
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await db.delete(subjects).where(eq(subjects.name, subjectName));
    await deleteUsersByIds(db, [colleagueId]);
    await deleteTestUsers(db, users);
    await app.close();
  });

  const configureYear = async (
    year: { id: number; startYear: number },
    subjectId: number,
    draft: boolean,
  ) => {
    const { id: academicYearId, startYear } = year;
    const classResponse = await post('/classes', {
      classNumber: draft ? 6 : 5,
      academicYearId,
      homeroomTeacherId: users.teacher.id,
    }).expect(201);
    const [schoolClass] = await classRows([academicYearId]);
    const classId = schoolClass.id;
    const assignmentsPath = `/classes/${classId}/subjects`;
    const assignmentResponse = await post(assignmentsPath, {
      subjectId,
      lessonsPerWeek: draft ? 5 : 4,
      teacherId: users.teacher.id,
    }).expect(201);

    const termDates = [
      {
        number: 1,
        startDate: `${startYear}-09-01`,
        endDate: `${startYear}-11-22`,
      },
      {
        number: 2,
        startDate: `${startYear}-11-23`,
        endDate: `${startYear + 1}-02-28`,
      },
      {
        number: 3,
        startDate: `${startYear + 1}-03-01`,
        endDate: `${startYear + 1}-05-31`,
      },
    ];
    const termResponse = await put('/terms', {
      academicYearId,
      terms: termDates,
    }).expect(200);
    const breakResponse = await post('/school-breaks', {
      academicYearId,
      type: 'vacation',
      name: 'Осенние каникулы',
      startDate: `${startYear}-11-23`,
      endDate: `${startYear}-11-29`,
    }).expect(201);
    const day = {
      classId,
      weekday: draft ? 'tuesday' : 'monday',
      effectiveFrom: `${startYear}-09-08`,
      blocks: [{ type: 'lesson', startTime: '08:30', endTime: '09:10' }],
    };
    const bellPath = `/bell-times?academicYearId=${academicYearId}`;
    const bellResponse = await put('/bell-times', {
      academicYearId,
      days: [day],
    }).expect(200);

    const classBody: unknown = classResponse.body;
    const assignment: unknown = assignmentResponse.body;
    const termBody: unknown = termResponse.body;
    const breakBody: unknown = breakResponse.body;
    const bells: unknown = bellResponse.body;
    const classesPath = `/classes?academicYearId=${academicYearId}`;
    const reads = [
      { path: classesPath, body: [classBody] },
      { path: assignmentsPath, body: [assignment] },
      { path: `/terms?academicYearId=${academicYearId}`, body: termBody },
      {
        path: `/school-breaks?academicYearId=${academicYearId}`,
        body: [breakBody],
      },
      { path: bellPath, body: bells },
    ];
    return { classesPath, classBody, assignmentsPath, termDates, day, reads };
  };

  const configureSchool = async () => {
    const [current, draft] = await yearRows();
    await post('/subjects', { name: subjectName }).expect(201);
    const [subject] = await db
      .select({ id: subjects.id, name: subjects.name })
      .from(subjects)
      .where(eq(subjects.name, subjectName));
    const old = await configureYear(current, subject.id, false);
    const next = await configureYear(draft, subject.id, true);
    return { current, draft, old, next, subject };
  };

  it('при замене рабочих дней сохраняет роли, назначения в двух годах и график коллеги', async () => {
    const { current, draft } = school;
    const oldBefore = await snapshot(current.id);
    const draftBefore = await snapshot(draft.id);
    const teacherId = users.teacher.id;
    const days = () =>
      db
        .select()
        .from(teacher_working_days)
        .where(
          inArray(teacher_working_days.teacher_id, [teacherId, colleagueId]),
        )
        .orderBy(teacher_working_days.teacher_id, teacher_working_days.weekday);
    const teacherRoles = () =>
      db
        .select()
        .from(users_roles)
        .where(eq(users_roles.user_id, teacherId))
        .orderBy(users_roles.role);
    const colleagueDays = (await days()).filter(
      (day) => day.teacher_id === colleagueId,
    );
    const rolesBefore = await teacherRoles();
    const weekdays = ['tuesday', 'thursday'];
    const graph = { teacherId, ...teacherName, weekdays };
    await put(`/teacher-working-days/${teacherId}`, { weekdays }).expect(
      200,
      graph,
    );
    await get('/teacher-working-days/me', 'teacher').expect(200, graph);
    const updatedDays = await days();
    expect(updatedDays.filter((day) => day.teacher_id === colleagueId)).toEqual(
      colleagueDays,
    );
    expect(
      updatedDays
        .filter((day) => day.teacher_id === teacherId)
        .map((day) => day.weekday),
    ).toEqual(weekdays);
    expect(await teacherRoles()).toEqual(rolesBefore);
    expect(await snapshot(current.id)).toEqual(oldBefore);
    expect(await snapshot(draft.id)).toEqual(draftBefore);
  });

  it('при запуске года меняет доступ администратора и отклоняет записи в архив, ожидавшие блокировку', async () => {
    const { current, draft, old, next, subject } = school;
    const oldBefore = await snapshot(current.id);
    const draftBefore = await snapshot(draft.id);
    const [holiday] = await db
      .insert(school_breaks)
      .values({
        academic_year_id: current.id,
        type: 'holiday',
        name: 'Праздничный день',
        start_date: `${current.startYear}-11-04`,
        end_date: `${current.startYear}-11-04`,
      })
      .returning({ id: school_breaks.id });
    await get(old.classesPath, 'admin').expect(200, [old.classBody]);
    await get(next.classesPath, 'admin').expect(403, {
      statusCode: 403,
      message: 'Нет доступа к классам этого учебного года',
      error: 'Forbidden',
    });

    const preview = await post('/academic-years/start-next/preview', {
      currentYearId: current.id,
    }).expect(200);
    const previewToken = readPreviewToken(preview.body);

    const [, started] = await runInLockQueue(db, lockAcademicYear(current.id), [
      deleteSchoolBreak(holiday.id).expect(204, ''),
      post(
        '/academic-years/start-next',
        {
          currentYearId: current.id,
          previewToken,
          confirmedEmptyClassIds: [next.day.classId],
        },
        'director',
      )
        .expect('Content-Type', /json/)
        .expect(200),
      ...[
        patch(`/school-breaks/${holiday.id}`, { name: 'Новое название' }),
        deleteSchoolBreak(holiday.id),
      ].map((pending) =>
        pending.expect('Content-Type', /json/).expect(404, {
          statusCode: 404,
          message: 'Период не найден',
          error: 'Not Found',
        }),
      ),
      put('/terms', {
        academicYearId: current.id,
        terms: [
          { ...old.termDates[0], endDate: `${current.startYear}-11-20` },
          ...old.termDates.slice(1),
        ],
      })
        .expect('Content-Type', /json/)
        .expect(409, {
          statusCode: 409,
          message: 'Нельзя изменять триместры в закрытом учебном году',
          error: 'Conflict',
        }),
      ...[
        patch(`/school-breaks/${oldBefore.breaks[0].id}`, {
          name: 'Другие каникулы',
        }),
        deleteSchoolBreak(oldBefore.breaks[0].id),
      ].map((pending) =>
        pending.expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message: 'Нельзя изменять календарь закрытого учебного года',
          error: 'Conflict',
        }),
      ),
      put('/bell-times', {
        academicYearId: current.id,
        days: [
          {
            ...old.day,
            blocks: [{ type: 'lesson', startTime: '09:00', endTime: '09:40' }],
          },
        ],
      })
        .expect('Content-Type', /json/)
        .expect(409, {
          statusCode: 409,
          message: 'Нельзя изменять звонки закрытого учебного года',
          error: 'Conflict',
        }),
    ]);

    const years = await yearRows();
    expect(years).toEqual([
      { ...current, status: 'closed' },
      { ...draft, status: 'current' },
      {
        id: expect.any(Number),
        startYear: startYears[2],
        maxClassNumber: draft.maxClassNumber,
        status: 'draft',
      },
    ]);
    const startedYear = {
      id: draft.id,
      startYear: draft.startYear,
      maxClassNumber: draft.maxClassNumber,
    };
    const newDraft = {
      id: years[2].id,
      startYear: startYears[2],
      maxClassNumber: draft.maxClassNumber,
    };
    const startBody: unknown = started.body;
    expect(startBody).toEqual({ current: startedYear, draft: newDraft });
    await get('/academic-years', 'admin').expect(200, { current: startedYear });
    await get(next.classesPath, 'admin').expect(200, [next.classBody]);
    await get(old.classesPath, 'admin').expect(403, {
      statusCode: 403,
      message: 'Нет доступа к классам этого учебного года',
      error: 'Forbidden',
    });
    for (const { path, body: expected } of [...old.reads, ...next.reads]) {
      const { body }: { body: unknown } = await get(path).expect(200);
      expect(body).toEqual(expected);
    }
    expect(await snapshot(current.id)).toEqual(oldBefore);
    expect(await snapshot(draft.id)).toEqual(draftBefore);

    const [assignment] = draftBefore.assignments;
    const lessonUpdate = { lessonsPerWeek: 6 };
    const expectedAssignment = {
      id: assignment.id,
      classId: next.day.classId,
      subject,
      teacher: { id: users.teacher.id, ...teacherName },
      ...lessonUpdate,
    };
    await patch(
      `${next.assignmentsPath}/${assignment.id}`,
      lessonUpdate,
    ).expect(200, expectedAssignment);
    await get(next.assignmentsPath, 'admin').expect(200, [expectedAssignment]);
    expect((await snapshot(draft.id)).assignments).toEqual([
      { ...assignment, lessons_per_week: 6, updated_at: expect.any(Date) },
    ]);
    expect(await snapshot(current.id)).toEqual(oldBefore);
  }, 15_000);
});
