import { hashPassword } from '@/common/security/index.js';
import {
  type Database,
  DB,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  type NewClassStudent,
  parent_students,
  refresh_tokens,
  type Role,
  sessions,
  student_withdrawals,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  enrollAlongsideHomeroomAssignment,
  lockAcademicYear,
  login,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const path = '/student-withdrawals';
const prefix = 'student-withdrawals';
const password = 'password';
const startYear = 2026;
const classNumber = 2;
const startDate = '2026-09-01';
const endDate = '2027-01-15';
const withdrawalDate = '2027-01-16';
const readmissionDate = '2027-02-10';
const missingId = '00000000-0000-4000-8000-000000000000';

describe('Выбытие учеников (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let yearId: number;
  let archiveYearId: number;
  let passwordHash: string;
  const classId = randomUUID();
  const otherClassId = randomUUID();
  const archiveClassId = randomUUID();
  const siblingEnrollmentId = randomUUID();
  const sibling = {
    id: randomUUID(),
    name: 'Елена',
    lastName: 'Яковлева',
    middleName: null,
  };

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${actors[role].accessToken}`;
  const authorize = (pending: Test, role: Role | null) =>
    role === null ? pending : pending.set('Authorization', auth(role));
  const post = (url: string, body?: object, role: Role | null = 'deputy') => {
    const pending = authorize(http().post(url), role);
    return body === undefined ? pending : pending.send(body);
  };
  const profile = (accessToken: string) =>
    http().get('/users/me').set('Authorization', `Bearer ${accessToken}`);
  const children = () =>
    http().get('/users/me/children').set('Authorization', auth('teacher'));
  const list = (id: string = classId, role: Role | null = 'deputy') =>
    authorize(http().get(path).query({ classId: id }), role);
  const roster = (date: string) =>
    http()
      .get(`/classes/${classId}/students`)
      .query({ date })
      .set('Authorization', auth('deputy'));
  const searchStudent = (identifier: string) =>
    http()
      .get('/users')
      .query({ search: identifier, role: 'student' })
      .set('Authorization', auth('deputy'));
  const getPeriods = (studentId: string) =>
    db
      .select({
        id: class_students.id,
        classId: class_students.class_id,
        studentId: class_students.student_id,
        startDate: class_students.start_date,
        endDate: class_students.end_date,
      })
      .from(class_students)
      .where(eq(class_students.student_id, studentId))
      .orderBy(class_students.start_date);
  const getWithdrawals = (periodId: string) =>
    db
      .select()
      .from(student_withdrawals)
      .where(eq(student_withdrawals.class_student_id, periodId));
  const activeSessions = (studentId: string) =>
    db.$count(
      sessions,
      and(eq(sessions.user_id, studentId), isNull(sessions.revoked_at)),
    );
  const activeRefreshTokens = (studentId: string) =>
    db
      .select({ id: refresh_tokens.session_id })
      .from(refresh_tokens)
      .innerJoin(sessions, eq(sessions.id, refresh_tokens.session_id))
      .where(
        and(eq(sessions.user_id, studentId), isNull(refresh_tokens.revoked_at)),
      );
  const lockStudent = (studentId: string) => (tx: Transaction) =>
    tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, studentId))
      .for('update');

  const seedStudent = async (label: string, lastName = 'Сидоров') => {
    const student = {
      id: randomUUID(),
      name: 'Максим',
      lastName,
      middleName: null,
    };
    const identifier = `student.withdrawals.${label}`;
    await db.insert(users).values({
      id: student.id,
      login: identifier,
      password_hash: passwordHash,
      name: student.name,
      last_name: lastName,
    });
    onTestFinished(async () => {
      await db
        .delete(student_withdrawals)
        .where(
          inArray(
            student_withdrawals.class_student_id,
            db
              .select({ id: class_students.id })
              .from(class_students)
              .where(eq(class_students.student_id, student.id)),
          ),
        );
      await db
        .delete(class_students)
        .where(eq(class_students.student_id, student.id));
      await db
        .delete(parent_students)
        .where(eq(parent_students.student_id, student.id));
      await deleteUsersByIds(db, [student.id]);
    });
    await db
      .insert(users_roles)
      .values({ user_id: student.id, role: 'student' });
    return { student, identifier };
  };

  const seedPeriod = async (
    studentId: string,
    fields: Partial<NewClassStudent> = {},
  ) => {
    const [period] = await db
      .insert(class_students)
      .values({
        student_id: studentId,
        class_id: classId,
        start_date: startDate,
        ...fields,
      })
      .returning();
    return period;
  };

  const seedWithdrawal = async (
    studentId: string,
    fields: Partial<NewClassStudent> = {},
    date = withdrawalDate,
  ) => {
    const createdAt = new Date();
    const period = await seedPeriod(studentId, {
      end_date: endDate,
      ...fields,
      updated_at: createdAt,
    });
    const [withdrawal] = await db
      .insert(student_withdrawals)
      .values({
        class_student_id: period.id,
        withdrawal_date: date,
        created_by: actors.deputy.id,
        created_at: createdAt,
      })
      .returning();
    return { period, withdrawal };
  };

  const previewTokenFor = async (studentId: string, role: Role = 'deputy') => {
    const { body }: { body: unknown } = await post(
      `${path}/preview`,
      { studentId, withdrawalDate },
      role,
    ).expect(200);
    return readPreviewToken(body);
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
    const [year, archive] = await db
      .insert(academic_years)
      .values([
        { start_year: startYear, status: 'current' },
        { start_year: startYear - 1, status: 'closed' },
      ])
      .returning({ id: academic_years.id });
    yearId = year.id;
    archiveYearId = archive.id;
    await db.insert(classes).values([
      { id: classId, academic_year_id: yearId, class_number: classNumber },
      {
        id: otherClassId,
        academic_year_id: yearId,
        class_number: classNumber + 1,
      },
      {
        id: archiveClassId,
        academic_year_id: archiveYearId,
        class_number: classNumber,
      },
    ]);
    await db.insert(users).values({
      id: sibling.id,
      login: 'student.withdrawals.sibling',
      password_hash: 'hash',
      name: sibling.name,
      last_name: sibling.lastName,
    });
    await db.insert(users_roles).values([
      { user_id: sibling.id, role: 'student' },
      { user_id: actors.teacher.id, role: 'parent' },
    ]);
    await seedPeriod(sibling.id, { id: siblingEnrollmentId });
  });

  afterAll(async () => {
    try {
      await db
        .delete(class_students)
        .where(eq(class_students.id, siblingEnrollmentId));
      await db
        .delete(classes)
        .where(inArray(classes.id, [classId, otherClassId, archiveClassId]));
      await db
        .delete(academic_years)
        .where(inArray(academic_years.id, [yearId, archiveYearId]));
      await db
        .delete(parent_students)
        .where(eq(parent_students.parent_id, actors.teacher.id));
      await deleteUsersByIds(db, [sibling.id]);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('закрывает доступ при выбытии и восстанавливает его с новым периодом после перерыва', async () => {
    const { student, identifier } = await seedStudent('cycle');
    const { id: studentId } = student;
    const { id: enrollmentId } = await seedPeriod(studentId);
    const teacher = {
      id: actors.teacher.id,
      name: 'Анна',
      lastName: 'Иванова',
      middleName: 'Сергеевна',
    };
    const studentProfile = {
      ...student,
      login: identifier,
      email: null,
      roles: ['student'],
    };
    const familyLinks = await db
      .insert(parent_students)
      .values([
        { parent_id: teacher.id, student_id: studentId },
        { parent_id: teacher.id, student_id: sibling.id },
      ])
      .returning();
    const firstSignIn = await login(app, identifier, password);
    const secondSignIn = await login(app, identifier, password);
    expect(await activeSessions(studentId)).toBe(2);
    expect(await activeRefreshTokens(studentId)).toHaveLength(2);

    await children().expect(200, [student, sibling]);
    await list().expect(200, []);
    const input = { studentId, withdrawalDate };
    const period = { classId, studentId, startDate, endDate };
    const { body: preview }: { body: unknown } = await http()
      .post(`${path}/preview`)
      .set('Authorization', auth('deputy'))
      .send(input)
      .expect(200);
    const previewToken = readPreviewToken(preview);
    expect(preview).toEqual({
      student,
      enrollmentId,
      classId,
      classNumber,
      startDate,
      withdrawalDate,
      endDate,
      parents: [teacher],
      previewToken,
    });
    expect(await getWithdrawals(enrollmentId)).toEqual([]);
    expect(await getPeriods(studentId)).toEqual([
      { id: enrollmentId, ...period, endDate: null },
    ]);
    await profile(firstSignIn.accessToken).expect(200, studentProfile);

    const created = await http()
      .post(path)
      .set('Authorization', auth('deputy'))
      .send({ ...input, previewToken })
      .expect(201);
    expect(await activeSessions(studentId)).toBe(0);
    expect(await activeRefreshTokens(studentId)).toEqual([]);
    const [withdrawal] = await getWithdrawals(enrollmentId);
    assert(withdrawal);
    expect(withdrawal).toEqual({
      id: expect.any(String),
      class_student_id: enrollmentId,
      withdrawal_date: withdrawalDate,
      created_by: actors.deputy.id,
      created_at: expect.any(Date),
      resolved_by: null,
      resolved_at: null,
      new_class_student_id: null,
    });
    const withdrawalResponse = {
      id: withdrawal.id,
      enrollmentId,
      ...period,
      withdrawalDate,
    };
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual(withdrawalResponse);
    const { name, lastName, middleName } = student;
    const studentRoster = { studentId, name, lastName, middleName };
    await list().expect(200, [
      { ...withdrawalResponse, name, lastName, middleName },
    ]);
    const siblingRoster = {
      id: siblingEnrollmentId,
      studentId: sibling.id,
      name: sibling.name,
      lastName: sibling.lastName,
      middleName: sibling.middleName,
      startDate,
      endDate: null,
    };
    await roster(endDate).expect(200, [
      { ...studentRoster, id: enrollmentId, startDate, endDate },
      siblingRoster,
    ]);
    await roster(withdrawalDate).expect(200, [siblingRoster]);

    const rejectedLogin = await http()
      .post('/auth/login')
      .send({ identifier, password })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
    expect(rejectedLogin.get('Set-Cookie')).toBeUndefined();
    const accessDuringGap = await profile(firstSignIn.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    const refreshDuringGap = await http()
      .post('/auth/refresh')
      .set('Cookie', firstSignIn.refreshCookie)
      .expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    expect(accessDuringGap.get('Set-Cookie')).toBeUndefined();
    expect(refreshDuringGap.get('Set-Cookie')).toBeUndefined();
    await searchStudent(identifier).expect(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    await children().expect(200, [sibling]);
    await http()
      .get('/teacher-working-days/me')
      .set('Authorization', auth('teacher'))
      .expect(200, {
        teacherId: teacher.id,
        name: teacher.name,
        lastName: teacher.lastName,
        middleName: teacher.middleName,
        weekdays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      });

    const readmitted = await http()
      .post(`${path}/${withdrawal.id}/readmit`)
      .set('Authorization', auth('director'))
      .send({ classId, startDate: readmissionDate })
      .expect(201);
    const periods = await getPeriods(studentId);
    const [, newPeriod] = periods;
    assert(newPeriod);
    expect(periods).toEqual([
      { id: enrollmentId, ...period },
      {
        id: expect.any(String),
        classId,
        studentId,
        startDate: readmissionDate,
        endDate: null,
      },
    ]);
    const readmittedBody: unknown = readmitted.body;
    expect(readmittedBody).toEqual(newPeriod);
    expect(await getWithdrawals(enrollmentId)).toEqual([
      {
        ...withdrawal,
        resolved_by: actors.director.id,
        resolved_at: expect.any(Date),
        new_class_student_id: newPeriod.id,
      },
    ]);
    await list().expect(200, []);

    const accessAfterReturn = await profile(secondSignIn.accessToken).expect(
      401,
      {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      },
    );
    const refreshAfterReturn = await http()
      .post('/auth/refresh')
      .set('Cookie', secondSignIn.refreshCookie)
      .expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    expect(accessAfterReturn.get('Set-Cookie')).toBeUndefined();
    expect(refreshAfterReturn.get('Set-Cookie')).toBeUndefined();
    const { accessToken } = await login(app, identifier, password);
    const signedInProfile = await profile(accessToken).expect(200);
    const signedInBody: unknown = signedInProfile.body;
    expect(signedInBody).toMatchObject({ id: studentId, login: identifier });
    await searchStudent(identifier).expect(200, {
      items: [studentProfile],
      total: 1,
      page: 1,
      limit: 20,
    });
    await children().expect(200, [student, sibling]);
    expect(
      await db
        .select()
        .from(parent_students)
        .where(eq(parent_students.parent_id, teacher.id)),
    ).toEqual(expect.arrayContaining(familyLinks));

    await roster('2027-02-09').expect(200, [siblingRoster]);
    await roster(readmissionDate).expect(200, [
      {
        ...studentRoster,
        id: newPeriod.id,
        startDate: readmissionDate,
        endDate: null,
      },
      siblingRoster,
    ]);
  });

  it('требует входа и полномочий завуча или директора на всех маршрутах', async () => {
    const requestsFor = (role: Role | null) => {
      const input = { studentId: actors.student.id, withdrawalDate };
      return [
        post(`${path}/preview`, input, role),
        post(path, { ...input, previewToken: '0'.repeat(64) }, role),
        list(classId, role),
        post(`${path}/${missingId}/cancel`, undefined, role),
        post(
          `${path}/${missingId}/readmit`,
          { classId, startDate: readmissionDate },
          role,
        ),
      ];
    };
    for (const pending of requestsFor(null)) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const pending of requestsFor('admin')) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    await list().expect(200, []);
  });

  it('учитывает совмещённую роль и отказывает после её отзыва за время ожидания блокировки', async () => {
    const { student } = await seedStudent('role');
    const period = await seedPeriod(student.id);
    const before = await getPeriods(student.id);
    const adminDeputy = and(
      eq(users_roles.user_id, actors.admin.id),
      eq(users_roles.role, 'deputy'),
    );
    await db
      .insert(users_roles)
      .values({ user_id: actors.admin.id, role: 'deputy' });
    onTestFinished(async () => {
      await db.delete(users_roles).where(adminDeputy);
    });
    const previewToken = await previewTokenFor(student.id, 'admin');

    const [denied] = await runInLockQueue(
      db,
      async (tx) => {
        await lockAcademicYear(yearId)(tx);
        await tx.delete(users_roles).where(adminDeputy);
      },
      [
        post(
          path,
          { studentId: student.id, withdrawalDate, previewToken },
          'admin',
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
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([]);
  });

  it('проверяет UUID, формат токена, параметры списка и пустое тело отмены', async () => {
    const { student } = await seedStudent('validation');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const before = await getPeriods(student.id);
    await post(`${path}/preview`, {
      studentId: 'invalid',
      withdrawalDate,
    }).expect(400, {
      statusCode: 400,
      message: ['studentId must be a UUID'],
      error: 'Bad Request',
    });
    await post(path, {
      studentId: student.id,
      withdrawalDate,
      previewToken: 'A'.repeat(64),
    }).expect(400, {
      statusCode: 400,
      message: ['previewToken must match /^[0-9a-f]{64}$/ regular expression'],
      error: 'Bad Request',
    });
    await authorize(
      http().get(path).query({ classId, extra: true }),
      'director',
    ).expect(400, {
      statusCode: 400,
      message: ['property extra should not exist'],
      error: 'Bad Request',
    });
    await list('invalid').expect(400, {
      statusCode: 400,
      message: ['classId must be a UUID'],
      error: 'Bad Request',
    });
    await post(`${path}/${withdrawal.id}/cancel`, {
      reason: 'лишнее поле',
    }).expect(400, {
      statusCode: 400,
      message: 'Тело запроса должно быть пустым',
      error: 'Bad Request',
    });
    await post(`${path}/${missingId}/cancel`).expect(404, {
      statusCode: 404,
      message: 'Выбытие не найдено',
      error: 'Not Found',
    });
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });

  it.each([
    ['2027-02-30', 'Указана несуществующая календарная дата'],
    [startDate, 'Дата выбытия должна быть позже даты начала обучения'],
    ['2027-09-01', 'Дата должна входить в границы учебного года'],
  ])(
    'отклоняет дату выбытия %s и сохраняет открытый период',
    async (date, message) => {
      const { student } = await seedStudent('invalid.date');
      const period = await seedPeriod(student.id);
      const before = await getPeriods(student.id);
      await post(`${path}/preview`, {
        studentId: student.id,
        withdrawalDate: date,
      }).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
      expect(await getPeriods(student.id)).toEqual(before);
      expect(await getWithdrawals(period.id)).toEqual([]);
    },
  );

  it('различает ученика с периодом только в архиве, неизвестный ID и взрослого', async () => {
    for (const studentId of [missingId, actors.teacher.id]) {
      await post(`${path}/preview`, { studentId, withdrawalDate }).expect(404, {
        statusCode: 404,
        message: 'Ученик не найден',
        error: 'Not Found',
      });
    }
    const { student } = await seedStudent('archived.open');
    await seedPeriod(student.id, {
      class_id: archiveClassId,
      start_date: '2025-09-01',
    });
    await post(`${path}/preview`, {
      studentId: student.id,
      withdrawalDate,
    }).expect(409, {
      statusCode: 409,
      message:
        'У ученика нет открытого периода обучения в текущем учебном году',
      error: 'Conflict',
    });
  });

  it('показывает действующих родителей по ФИО и отклоняет подтверждение после изменения связей', async () => {
    const { student } = await seedStudent('parents');
    const period = await seedPeriod(student.id);
    const before = await getPeriods(student.id);
    const inactiveId = randomUUID();
    await db.insert(users).values({
      id: inactiveId,
      email: `${prefix}-inactive@school.test`,
      password_hash: passwordHash,
      name: 'Ирина',
      last_name: 'Андреева',
      deleted_at: new Date(),
    });
    onTestFinished(async () => {
      await db
        .delete(parent_students)
        .where(eq(parent_students.parent_id, inactiveId));
      await deleteUsersByIds(db, [inactiveId]);
    });
    await db
      .insert(users_roles)
      .values({ user_id: inactiveId, role: 'parent' });
    await db.insert(parent_students).values([
      { parent_id: actors.parent.id, student_id: student.id },
      { parent_id: inactiveId, student_id: student.id },
    ]);
    const input = { studentId: student.id, withdrawalDate };
    const previewToken = await previewTokenFor(student.id);
    await db
      .insert(parent_students)
      .values({ parent_id: actors.teacher.id, student_id: student.id });

    await post(path, { ...input, previewToken }).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    const { body }: { body: unknown } = await post(
      `${path}/preview`,
      input,
    ).expect(200);
    expect(body).toMatchObject({
      parents: [
        {
          id: actors.teacher.id,
          name: 'Анна',
          lastName: 'Иванова',
          middleName: 'Сергеевна',
        },
        {
          id: actors.parent.id,
          name: 'Мария',
          lastName: 'Петрова',
          middleName: 'Ивановна',
        },
      ],
    });
    expect(await getWithdrawals(period.id)).toEqual([]);
    expect(await getPeriods(student.id)).toEqual(before);
  });

  it('сортирует список неразрешённых выбытий по ФИО и отличает неизвестный класс', async () => {
    const expected = [];
    for (const [label, lastName] of [
      ['sort.first', 'Яковлев'],
      ['sort.second', 'Ильин'],
    ]) {
      const { student } = await seedStudent(label, lastName);
      const { period, withdrawal } = await seedWithdrawal(student.id);
      expected.unshift({
        id: withdrawal.id,
        enrollmentId: period.id,
        classId,
        studentId: student.id,
        startDate,
        endDate,
        withdrawalDate,
        name: student.name,
        lastName,
        middleName: null,
      });
    }
    await list().expect(200, expected);
    await list(missingId).expect(404, {
      statusCode: 404,
      message: 'Класс не найден',
      error: 'Not Found',
    });
  });

  it('отклоняет ожидающий вход при выбытии и прежний предпросмотр после отмены', async () => {
    const { student, identifier } = await seedStudent('cancel');
    const period = await seedPeriod(student.id);
    const before = await getPeriods(student.id);
    const { accessToken } = await login(app, identifier, password);
    const previewToken = await previewTokenFor(student.id);
    const input = { studentId: student.id, withdrawalDate, previewToken };
    const [created, deniedLogin] = await runInLockQueue(
      db,
      lockStudent(student.id),
      [
        post(path, input).expect('Content-Type', /json/).expect(201),
        http()
          .post('/auth/login')
          .send({ identifier, password })
          .expect('Content-Type', /json/)
          .expect(401, {
            statusCode: 401,
            message: 'Неверный логин или пароль',
            error: 'Unauthorized',
          }),
      ],
    );
    const [withdrawal] = await getWithdrawals(period.id);
    assert(withdrawal);
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual({
      id: withdrawal.id,
      enrollmentId: period.id,
      studentId: student.id,
      classId,
      startDate,
      endDate,
      withdrawalDate,
    });
    expect(created.get('Set-Cookie')).toBeUndefined();
    expect(deniedLogin.get('Set-Cookie')).toBeUndefined();
    expect(await activeSessions(student.id)).toBe(0);

    await post(path, input).expect(409, {
      statusCode: 409,
      message: 'Выбытие ученика уже оформлено',
      error: 'Conflict',
    });
    await post(`${path}/${withdrawal.id}/cancel`, undefined, 'director').expect(
      200,
      before[0],
    );
    await post(path, input).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    await post(`${path}/${withdrawal.id}/cancel`).expect(409, {
      statusCode: 409,
      message: 'Это выбытие уже отменили или ученика приняли снова',
      error: 'Conflict',
    });
    await profile(accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    await login(app, identifier, password);
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([
      {
        ...withdrawal,
        resolved_by: actors.director.id,
        resolved_at: expect.any(Date),
      },
    ]);
  });

  it('принимает из архивного класса в текущий год, сохраняя закрытый период', async () => {
    const { student } = await seedStudent('archive');
    const { period, withdrawal } = await seedWithdrawal(
      student.id,
      {
        class_id: archiveClassId,
        start_date: '2025-09-01',
        end_date: '2026-08-30',
      },
      '2026-08-31',
    );
    const url = `${path}/${withdrawal.id}`;

    await list().expect(200, []);
    await list(archiveClassId).expect(200, [
      {
        id: withdrawal.id,
        enrollmentId: period.id,
        classId: archiveClassId,
        studentId: student.id,
        startDate: period.start_date,
        endDate: period.end_date,
        withdrawalDate: withdrawal.withdrawal_date,
        name: student.name,
        lastName: student.lastName,
        middleName: null,
      },
    ]);
    await post(`${url}/cancel`).expect(409, {
      statusCode: 409,
      message: 'Операция доступна только в текущем учебном году',
      error: 'Conflict',
    });
    await post(`${url}/readmit`, {
      classId: archiveClassId,
      startDate: '2026-08-31',
    }).expect(409, {
      statusCode: 409,
      message: 'Операция доступна только в текущем учебном году',
      error: 'Conflict',
    });
    await post(`${url}/readmit`, { classId: missingId, startDate }).expect(
      404,
      {
        statusCode: 404,
        message: 'Класс не найден',
        error: 'Not Found',
      },
    );
    const { body }: { body: unknown } = await post(`${url}/readmit`, {
      classId,
      startDate,
    }).expect(201);
    const periods = await getPeriods(student.id);
    expect(periods).toEqual([
      {
        id: period.id,
        classId: archiveClassId,
        studentId: student.id,
        startDate: period.start_date,
        endDate: period.end_date,
      },
      {
        id: expect.any(String),
        classId,
        studentId: student.id,
        startDate,
        endDate: null,
      },
    ]);
    expect(body).toEqual(periods[1]);
  });

  it('проверяет дату приёма и не даёт обойти выбытие обычным зачислением', async () => {
    const { student } = await seedStudent('readmission.date');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const before = await getPeriods(student.id);
    const url = `${path}/${withdrawal.id}/readmit`;
    for (const date of [endDate, withdrawalDate]) {
      await post(url, { classId, startDate: date }).expect(400, {
        statusCode: 400,
        message: 'Дата повторного приёма должна быть позже даты выбытия',
        error: 'Bad Request',
      });
    }
    await post(url, { classId, startDate: '2027-09-01' }).expect(400, {
      statusCode: 400,
      message: 'Дата должна входить в границы учебного года',
      error: 'Bad Request',
    });
    await post(`/classes/${classId}/students`, {
      studentId: student.id,
      startDate: readmissionDate,
    }).expect(404, {
      statusCode: 404,
      message: 'Ученик не найден',
      error: 'Not Found',
    });
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });

  it('сохраняет независимую блокировку при отмене и попытке повторного приёма', async () => {
    const { student } = await seedStudent('disabled');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const deletedAt = new Date();
    await db
      .update(users)
      .set({ deleted_at: deletedAt })
      .where(eq(users.id, student.id));
    const before = await getPeriods(student.id);

    for (const pending of [
      post(`${path}/${withdrawal.id}/cancel`),
      post(`${path}/${withdrawal.id}/readmit`, {
        classId,
        startDate: readmissionDate,
      }),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Ученик не найден',
        error: 'Not Found',
      });
    }
    expect(
      await db
        .select({ deletedAt: users.deleted_at })
        .from(users)
        .where(eq(users.id, student.id)),
    ).toEqual([{ deletedAt }]);
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });

  it('отказывает в восстановлении при пересечении с существующим периодом', async () => {
    const { student } = await seedStudent('conflict');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    await seedPeriod(student.id, { start_date: '2027-02-01' });
    const before = await getPeriods(student.id);

    for (const pending of [
      post(`${path}/${withdrawal.id}/cancel`),
      post(`${path}/${withdrawal.id}/readmit`, {
        classId,
        startDate: readmissionDate,
      }),
    ]) {
      await pending.expect(409, {
        statusCode: 409,
        message: 'Ученик уже зачислен в класс',
        error: 'Conflict',
      });
    }
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });

  it('сохраняет назначение руководителя и повторное зачисление при одновременных запросах одного завуча', async () => {
    const { student } = await seedStudent('assignment.race');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const readmission = { classId, startDate: readmissionDate };
    const [closed] = await getPeriods(student.id);
    const readmitted = await enrollAlongsideHomeroomAssignment(
      app,
      db,
      actors,
      { id: classId, academicYearId: yearId, classNumber },
      post(`${path}/${withdrawal.id}/readmit`, readmission),
    );
    const periods = await getPeriods(student.id);
    expect(periods).toEqual([
      closed,
      {
        id: expect.any(String),
        ...readmission,
        studentId: student.id,
        endDate: null,
      },
    ]);
    const [, newPeriod] = periods;
    const body: unknown = readmitted.body;
    expect(body).toEqual(newPeriod);
    expect(await getWithdrawals(period.id)).toEqual([
      {
        ...withdrawal,
        new_class_student_id: newPeriod.id,
        resolved_by: actors.deputy.id,
        resolved_at: expect.any(Date),
      },
    ]);
  }, 10_000);

  it('разрешает выбытие один раз, когда приём и отмена ожидают одну блокировку', async () => {
    const { student } = await seedStudent('completion.race');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const url = `${path}/${withdrawal.id}`;
    const readmission = { classId, startDate: readmissionDate };

    const [readmitted, denied] = await runInLockQueue(
      db,
      lockStudent(student.id),
      [
        post(`${url}/readmit`, readmission, 'director')
          .expect('Content-Type', /json/)
          .expect(201),
        post(`${url}/cancel`).expect('Content-Type', /json/).expect(409, {
          statusCode: 409,
          message: 'Это выбытие уже отменили или ученика приняли снова',
          error: 'Conflict',
        }),
      ],
    );
    expect(readmitted.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    const periods = await getPeriods(student.id);
    const [, newPeriod] = periods;
    assert(newPeriod);
    expect(periods).toEqual([
      { id: period.id, classId, studentId: student.id, startDate, endDate },
      {
        id: expect.any(String),
        ...readmission,
        studentId: student.id,
        endDate: null,
      },
    ]);
    const body: unknown = readmitted.body;
    expect(body).toEqual(newPeriod);
    await post(`${url}/readmit`, readmission).expect(409, {
      statusCode: 409,
      message: 'Это выбытие уже отменили или ученика приняли снова',
      error: 'Conflict',
    });
    expect(await getWithdrawals(period.id)).toEqual([
      {
        ...withdrawal,
        new_class_student_id: newPeriod.id,
        resolved_by: actors.director.id,
        resolved_at: expect.any(Date),
      },
    ]);
  });

  it.each(['исправление', 'выбытие'] as const)(
    'отклоняет второй запрос, когда первым завершилось %s',
    async (first) => {
      const {
        student: { id: studentId },
      } = await seedStudent('correction.race');
      const { id } = await seedPeriod(studentId);
      const previewToken = await previewTokenFor(studentId);
      const correct = http()
        .patch(`/classes/${classId}/students/${id}`)
        .set('Authorization', auth('deputy'))
        .send({ targetClassId: otherClassId, expectedYearStatus: 'current' })
        .expect('Content-Type', /json/);
      const withdraw = post(path, {
        studentId,
        withdrawalDate,
        previewToken,
      }).expect('Content-Type', /json/);
      const before = { id, classId, studentId, startDate, endDate: null };

      if (first === 'исправление') {
        const corrected = { ...before, classId: otherClassId };
        await runInLockQueue(db, lockStudent(studentId), [
          correct.expect(200, corrected),
          withdraw.expect(409, {
            statusCode: 409,
            message: 'Предварительный просмотр устарел',
            error: 'Conflict',
          }),
        ]);
        const { body }: { body: unknown } = await post(`${path}/preview`, {
          studentId,
          withdrawalDate,
        }).expect(200);
        expect(body).toMatchObject({
          enrollmentId: id,
          classId: otherClassId,
          classNumber: classNumber + 1,
        });
        expect(readPreviewToken(body)).not.toBe(previewToken);
        expect(await getPeriods(studentId)).toEqual([corrected]);
        expect(await getWithdrawals(id)).toEqual([]);
        return;
      }

      const [created] = await runInLockQueue(db, lockStudent(studentId), [
        withdraw.expect(201),
        correct.expect(409, {
          statusCode: 409,
          message: 'Зачисление изменилось. Обновите состав класса',
          error: 'Conflict',
        }),
      ]);
      const closed = { ...before, endDate };
      expect(await getPeriods(studentId)).toEqual([closed]);
      const withdrawals = await getWithdrawals(id);
      expect(withdrawals).toEqual([
        {
          id: expect.any(String),
          class_student_id: id,
          withdrawal_date: withdrawalDate,
          created_by: actors.deputy.id,
          created_at: expect.any(Date),
          resolved_by: null,
          resolved_at: null,
          new_class_student_id: null,
        },
      ]);
      const body: unknown = created.body;
      expect(body).toEqual({
        id: withdrawals[0].id,
        enrollmentId: id,
        classId,
        studentId,
        startDate,
        endDate,
        withdrawalDate,
      });
    },
    10_000,
  );

  it('откатывает закрытие периода и отзыв сессии, если PostgreSQL отклонил отзыв refresh-токена', async () => {
    const { student, identifier } = await seedStudent('withdrawal.rollback');
    const period = await seedPeriod(student.id);
    const before = await getPeriods(student.id);
    await login(app, identifier, password);
    const tokens = await activeRefreshTokens(student.id);
    assert(tokens[0]);
    const previewToken = await previewTokenFor(student.id);
    await rejectTableWrites(
      db,
      refresh_tokens,
      'test_withdrawal_refresh_rejected',
      eq(refresh_tokens.session_id, tokens[0].id),
    );

    await post(path, {
      studentId: student.id,
      withdrawalDate,
      previewToken,
    }).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([]);
    expect(await activeSessions(student.id)).toBe(1);
    expect(await activeRefreshTokens(student.id)).toEqual(tokens);
  });

  it('откатывает новый период, если PostgreSQL отклонил закрытие записи о выбытии', async () => {
    const { student } = await seedStudent('readmission.rollback');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const before = await getPeriods(student.id);
    await rejectTableWrites(
      db,
      student_withdrawals,
      'test_readmission_resolution_rejected',
      eq(student_withdrawals.id, withdrawal.id),
    );

    await post(`${path}/${withdrawal.id}/readmit`, {
      classId,
      startDate: readmissionDate,
    }).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(await getPeriods(student.id)).toEqual(before);
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });

  it('ограничивает действующие выбытия и согласованность полей восстановления в PostgreSQL', async () => {
    const { student } = await seedStudent('constraints');
    const { period, withdrawal } = await seedWithdrawal(student.id);
    const byId = eq(student_withdrawals.id, withdrawal.id);
    await expect(
      db.insert(student_withdrawals).values({
        class_student_id: period.id,
        withdrawal_date: withdrawalDate,
        created_by: actors.deputy.id,
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'student_withdrawals_one_unresolved_per_period',
      },
    });
    await expect(
      db
        .update(student_withdrawals)
        .set({ resolved_at: new Date() })
        .where(byId),
    ).rejects.toMatchObject({
      cause: {
        code: '23514',
        constraint: 'student_withdrawals_resolution_pair',
      },
    });
    await expect(
      db
        .update(student_withdrawals)
        .set({
          resolved_at: new Date(),
          resolved_by: actors.director.id,
          new_class_student_id: period.id,
        })
        .where(byId),
    ).rejects.toMatchObject({
      cause: {
        code: '23514',
        constraint: 'student_withdrawals_new_period_requires_resolution',
      },
    });
    expect(await getWithdrawals(period.id)).toEqual([withdrawal]);
  });
});
