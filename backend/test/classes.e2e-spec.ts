import type { HomeroomTeacherResponse } from '@/features/classes/interfaces/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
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
  deleteUsersByIds,
  lockAcademicYear,
  lockTable,
  runInLockQueue,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const missingYearId = 999_999;
const missingUuid = '00000000-0000-4000-8000-000000000000';

describe('Классы (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let teacher: HomeroomTeacherResponse;
  let closedYearId: number;
  let currentYearId: number;
  let draftYearId: number;
  let yearIds: number[];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const getClasses = (yearId: number | string, role: Role) =>
    http()
      .get(`/classes?academicYearId=${yearId}`)
      .set('Authorization', auth(role));
  const createClass = (body: object, role: Role) =>
    http().post('/classes').set('Authorization', auth(role)).send(body);
  const updateHomeroomTeacher = (classId: string, body: object, role: Role) =>
    http()
      .patch(`/classes/${classId}/homeroom-teacher`)
      .set('Authorization', auth(role))
      .send(body);

  const classFields = {
    id: classes.id,
    classNumber: classes.class_number,
    academicYearId: classes.academic_year_id,
    homeroomTeacherId: classes.homeroom_teacher_id,
  };

  const getClassRows = (yearId: number) =>
    db
      .select(classFields)
      .from(classes)
      .where(eq(classes.academic_year_id, yearId))
      .orderBy(classes.class_number);

  const seedClass = async (yearId: number, teacherId: string | null = null) => {
    const [row] = await db
      .insert(classes)
      .values({
        class_number: 5,
        academic_year_id: yearId,
        homeroom_teacher_id: teacherId,
      })
      .returning(classFields);
    return row;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'classes');
    teacher = {
      id: users.teacher.id,
      lastName: 'Иванова',
      name: 'Анна',
      middleName: 'Сергеевна',
    };

    const [closed, current, draft] = await db
      .insert(academic_years)
      .values([
        { start_year: 2031, status: 'closed' },
        { start_year: 2032, status: 'current', max_class_number: 11 },
        { start_year: 2033, status: 'draft' },
      ])
      .returning({ id: academic_years.id });

    closedYearId = closed.id;
    currentYearId = current.id;
    draftYearId = draft.id;
    yearIds = [closedYearId, currentYearId, draftYearId];
  });

  afterEach(async () => {
    await db.delete(classes).where(inArray(classes.academic_year_id, yearIds));
  });

  afterAll(async () => {
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('требует входа для чтения и изменения классов', async () => {
    for (const pending of [
      http().get(`/classes?academicYearId=${currentYearId}`),
      http()
        .post('/classes')
        .send({ classNumber: 1, academicYearId: currentYearId }),
      http()
        .patch(`/classes/${missingUuid}/homeroom-teacher`)
        .send({ homeroomTeacherId: null }),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
  });

  it('запрещает ученику читать список, а учителю и администратору изменять классы', async () => {
    const existing = await seedClass(currentYearId);
    for (const pending of [
      getClasses(currentYearId, 'student'),
      ...(['teacher', 'admin'] as const).flatMap((role) => [
        createClass({ classNumber: 1, academicYearId: currentYearId }, role),
        updateHomeroomTeacher(
          existing.id,
          { homeroomTeacherId: teacher.id },
          role,
        ),
      ]),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getClassRows(currentYearId)).toEqual([existing]);
  });

  it('сортирует классы по номерам и ограничивает чтение учителя и администратора текущим годом', async () => {
    const [class11, class1] = await db
      .insert(classes)
      .values([
        { class_number: 11, academic_year_id: currentYearId },
        {
          class_number: 1,
          academic_year_id: currentYearId,
          homeroom_teacher_id: teacher.id,
        },
      ])
      .returning({ id: classes.id });

    const expected = [
      {
        id: class1.id,
        classNumber: 1,
        academicYearId: currentYearId,
        homeroomTeacher: teacher,
      },
      {
        id: class11.id,
        classNumber: 11,
        academicYearId: currentYearId,
        homeroomTeacher: null,
      },
    ];

    for (const role of ['teacher', 'admin'] as const) {
      await getClasses(currentYearId, role).expect(200, expected);
      for (const yearId of [draftYearId, closedYearId]) {
        await getClasses(yearId, role).expect(403, {
          statusCode: 403,
          message: 'Нет доступа к классам этого учебного года',
          error: 'Forbidden',
        });
      }
    }
    await getClasses(closedYearId, 'director').expect(200, []);
  });

  it('разрешает одному учителю руководить классами в разных годах', async () => {
    for (const [academicYearId, role] of [
      [currentYearId, 'deputy'],
      [draftYearId, 'director'],
    ] as const) {
      const body = {
        classNumber: 5,
        academicYearId,
        homeroomTeacherId: teacher.id,
      };
      const created = await createClass(body, role).expect(201);
      const rows = await getClassRows(academicYearId);
      expect(rows).toEqual([{ id: expect.any(String), ...body }]);
      const expected = {
        id: rows[0].id,
        classNumber: 5,
        academicYearId,
        homeroomTeacher: teacher,
      };
      expect(created.body).toEqual(expected);
      await getClasses(academicYearId, 'deputy').expect(200, [expected]);
    }
  });

  it('создаёт класс без руководителя, назначает, меняет и снимает учителя', async () => {
    await db
      .update(academic_years)
      .set({ max_class_number: 10 })
      .where(eq(academic_years.id, currentYearId));
    onTestFinished(async () => {
      await db
        .update(academic_years)
        .set({ max_class_number: 11 })
        .where(eq(academic_years.id, currentYearId));
    });
    await createClass(
      { classNumber: 11, academicYearId: currentYearId },
      'deputy',
    ).expect(409, {
      statusCode: 409,
      message: 'Номер класса превышает выпускной класс этого учебного года',
      error: 'Conflict',
    });
    expect(await getClassRows(currentYearId)).toEqual([]);

    const body = { classNumber: 10, academicYearId: currentYearId };
    const created = await createClass(body, 'director').expect(201);
    const [row] = await getClassRows(currentYearId);
    expect(row).toEqual({
      id: expect.any(String),
      ...body,
      homeroomTeacherId: null,
    });
    const schoolClass = { ...body, id: row.id };
    expect(created.body).toEqual({ ...schoolClass, homeroomTeacher: null });

    const second = await app.get(UsersRepository).createWithRoles(
      {
        email: 'classes-teacher-2@school.test',
        password_hash: 'hash',
        last_name: 'Петров',
        name: 'Иван',
      },
      ['admin', 'teacher'],
    );
    onTestFinished(() => deleteUsersByIds(db, [second.id]));
    const secondTeacher = {
      id: second.id,
      lastName: 'Петров',
      name: 'Иван',
      middleName: null,
    };
    for (const [homeroomTeacher, role] of [
      [teacher, 'deputy'],
      [secondTeacher, 'director'],
      [null, 'deputy'],
    ] as const) {
      const homeroomTeacherId = homeroomTeacher?.id ?? null;
      await updateHomeroomTeacher(row.id, { homeroomTeacherId }, role).expect(
        200,
        {
          ...schoolClass,
          homeroomTeacher,
        },
      );
      expect(await getClassRows(currentYearId)).toEqual([
        { ...row, homeroomTeacherId },
      ]);
    }
  });

  it.each(['PATCH', 'POST'] as const)(
    'согласует выпускной класс черновика с созданием класса, если первым идёт %s',
    async (first) => {
      const patchFirst = first === 'PATCH';
      onTestFinished(async () => {
        await db
          .update(academic_years)
          .set({ max_class_number: 7 })
          .where(eq(academic_years.id, draftYearId));
      });
      const [existing] = await db
        .insert(classes)
        .values([
          { class_number: 6, academic_year_id: draftYearId },
          { class_number: 11, academic_year_id: currentYearId },
        ])
        .returning(classFields);

      const classBody = { classNumber: 7, academicYearId: draftYearId };
      const create = createClass(classBody, 'director').expect(
        'Content-Type',
        /json/,
      );
      const patch = http()
        .patch(`/academic-years/${draftYearId}/max-class-number`)
        .set('Authorization', auth('deputy'))
        .send({ maxClassNumber: 6 })
        .expect('Content-Type', /json/);
      if (patchFirst) {
        patch.expect(200, {
          id: draftYearId,
          startYear: 2033,
          maxClassNumber: 6,
        });
        create.expect(409, {
          statusCode: 409,
          message: 'Номер класса превышает выпускной класс этого учебного года',
          error: 'Conflict',
        });
      } else {
        create.expect(201);
        patch.expect(409, {
          statusCode: 409,
          message:
            'В этом учебном году уже есть класс выше выбранного выпускного',
          error: 'Conflict',
        });
      }

      const [firstResponse] = await runInLockQueue(
        db,
        lockAcademicYear(draftYearId),
        patchFirst ? [patch, create] : [create, patch],
      );

      const years = await db
        .select({
          id: academic_years.id,
          status: academic_years.status,
          maxClassNumber: academic_years.max_class_number,
        })
        .from(academic_years)
        .where(inArray(academic_years.id, [currentYearId, draftYearId]))
        .orderBy(academic_years.start_year);
      expect(years).toEqual([
        { id: currentYearId, status: 'current', maxClassNumber: 11 },
        {
          id: draftYearId,
          status: 'draft',
          maxClassNumber: patchFirst ? 6 : 7,
        },
      ]);
      const rows = await getClassRows(draftYearId);
      if (patchFirst) {
        expect(rows).toEqual([existing]);
      } else {
        expect(rows).toEqual([
          existing,
          { id: expect.any(String), ...classBody, homeroomTeacherId: null },
        ]);
        expect(firstResponse.body).toEqual({
          id: rows[1].id,
          ...classBody,
          homeroomTeacher: null,
        });
      }
    },
    10_000,
  );

  it.each(['удалён', 'лишён ролей'])(
    'не меняет руководителя, если кандидат %s',
    async (state) => {
      const row = await seedClass(currentYearId, teacher.id);
      const candidate = await app.get(UsersRepository).createWithRoles(
        {
          email: 'classes-inactive@school.test',
          password_hash: 'hash',
          last_name: 'Петров',
          name: 'Иван',
          deleted_at: state === 'удалён' ? new Date() : null,
        },
        ['teacher'],
      );
      onTestFinished(() => deleteUsersByIds(db, [candidate.id]));
      if (state === 'лишён ролей') {
        await db
          .delete(users_roles)
          .where(eq(users_roles.user_id, candidate.id));
      }

      await updateHomeroomTeacher(
        row.id,
        { homeroomTeacherId: candidate.id },
        'deputy',
      ).expect(400, {
        statusCode: 400,
        message: 'Учитель не найден',
        error: 'Bad Request',
      });
      expect(await getClassRows(currentYearId)).toEqual([row]);
    },
  );

  it('возвращает 404, если учебный год или класс не найден', async () => {
    for (const pending of [
      getClasses(missingYearId, 'deputy'),
      createClass(
        {
          classNumber: 5,
          academicYearId: missingYearId,
          homeroomTeacherId: missingUuid,
        },
        'deputy',
      ),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Учебный год не найден',
        error: 'Not Found',
      });
    }
    expect(await getClassRows(missingYearId)).toEqual([]);
    await updateHomeroomTeacher(
      missingUuid,
      { homeroomTeacherId: null },
      'deputy',
    ).expect(404, {
      statusCode: 404,
      message: 'Класс не найден',
      error: 'Not Found',
    });
  });

  it('возвращает 400 при неверных параметрах запроса', async () => {
    const existing = await seedClass(currentYearId);

    for (const id of ['abc', '0', '1e1', '1.0', '0x10', '2147483648']) {
      await getClasses(id, 'deputy').expect(400);
    }
    for (const body of [
      { classNumber: 0 },
      { classNumber: 12 },
      { classNumber: 6, extra: true },
    ]) {
      await createClass(
        { ...body, academicYearId: currentYearId },
        'deputy',
      ).expect(400);
    }
    await updateHomeroomTeacher(
      'not-a-uuid',
      { homeroomTeacherId: null },
      'deputy',
    ).expect(400);
    await updateHomeroomTeacher(existing.id, {}, 'deputy').expect(400);
    expect(await getClassRows(currentYearId)).toEqual([existing]);
  });

  it('отклоняет назначение неизвестного пользователя или кандидата без роли учителя', async () => {
    const existing = await seedClass(currentYearId);
    const body = { classNumber: 6, academicYearId: currentYearId };

    await createClass(
      { ...body, homeroomTeacherId: missingUuid },
      'deputy',
    ).expect(400, {
      statusCode: 400,
      message: 'Учитель не найден',
      error: 'Bad Request',
    });

    for (const role of ['student', 'admin'] as const) {
      const assignment = { homeroomTeacherId: users[role].id };
      for (const pending of [
        createClass({ ...body, ...assignment }, 'deputy'),
        updateHomeroomTeacher(existing.id, assignment, 'deputy'),
      ]) {
        await pending.expect(400, {
          statusCode: 400,
          message: 'Классным руководителем может быть только учитель',
          error: 'Bad Request',
        });
      }
    }
    expect(await getClassRows(currentYearId)).toEqual([existing]);
  });

  it('возвращает 409 при дубликате номера класса или руководителя в одном году', async () => {
    const [class5, class6] = await db
      .insert(classes)
      .values([
        {
          class_number: 5,
          academic_year_id: currentYearId,
          homeroom_teacher_id: teacher.id,
        },
        { class_number: 6, academic_year_id: currentYearId },
      ])
      .returning(classFields);

    await createClass(
      { classNumber: 5, academicYearId: currentYearId },
      'deputy',
    ).expect(409, {
      statusCode: 409,
      message: 'Класс с таким номером в этом учебном году уже есть',
      error: 'Conflict',
    });

    const assignment = { homeroomTeacherId: teacher.id };
    for (const pending of [
      createClass(
        { classNumber: 7, academicYearId: currentYearId, ...assignment },
        'deputy',
      ),
      updateHomeroomTeacher(class6.id, assignment, 'deputy'),
    ]) {
      await pending.expect(409, {
        statusCode: 409,
        message:
          'Этот учитель уже классный руководитель другого класса в этом учебном году',
        error: 'Conflict',
      });
    }
    expect(await getClassRows(currentYearId)).toEqual([class5, class6]);
  });

  it('при одновременных запросах создаёт один класс с заданным номером', async () => {
    const existing = await seedClass(currentYearId, teacher.id);
    const body = { classNumber: 6, academicYearId: currentYearId };

    const responses = await runWithLock(db, lockTable(classes), [
      createClass(body, 'deputy'),
      createClass(body, 'director'),
    ]);
    const [created, conflict] = responses.toSorted(
      (a, b) => a.status - b.status,
    );
    expect(created.status).toBe(201);
    expect(conflict.status).toBe(409);
    const conflictBody: unknown = conflict.body;
    expect(conflictBody).toEqual({
      statusCode: 409,
      message: 'Класс с таким номером в этом учебном году уже есть',
      error: 'Conflict',
    });

    const rows = await getClassRows(currentYearId);
    expect(rows).toEqual([
      existing,
      { id: expect.any(String), ...body, homeroomTeacherId: null },
    ]);
    const createdClass = { id: rows[1].id, ...body, homeroomTeacher: null };
    const createdBody: unknown = created.body;
    expect(createdBody).toEqual(createdClass);
    await getClasses(currentYearId, 'deputy').expect(200, [
      {
        id: existing.id,
        classNumber: existing.classNumber,
        academicYearId: currentYearId,
        homeroomTeacher: teacher,
      },
      createdClass,
    ]);
  }, 10_000);

  it('при одновременных назначениях закрепляет руководителя за одним классом', async () => {
    await db.insert(classes).values([
      { class_number: 5, academic_year_id: currentYearId },
      { class_number: 6, academic_year_id: currentYearId },
    ]);
    const before = await getClassRows(currentYearId);
    const assignment = { homeroomTeacherId: teacher.id };
    const responses = await runWithLock(db, lockTable(classes), [
      updateHomeroomTeacher(before[0].id, assignment, 'deputy'),
      updateHomeroomTeacher(before[1].id, assignment, 'director'),
    ]);
    const [updated, conflict] = responses.toSorted(
      (a, b) => a.status - b.status,
    );
    const winner = before[responses.indexOf(updated)];
    expect(updated.status).toBe(200);
    const updatedBody: unknown = updated.body;
    expect(updatedBody).toEqual({
      id: winner.id,
      classNumber: winner.classNumber,
      academicYearId: currentYearId,
      homeroomTeacher: teacher,
    });
    expect(conflict.status).toBe(409);
    const conflictBody: unknown = conflict.body;
    expect(conflictBody).toEqual({
      statusCode: 409,
      message:
        'Этот учитель уже классный руководитель другого класса в этом учебном году',
      error: 'Conflict',
    });
    expect(await getClassRows(currentYearId)).toEqual(
      before.map((row) =>
        row.id === winner.id ? { ...row, ...assignment } : row,
      ),
    );
  }, 10_000);

  it('возвращает 409 при создании класса и смене руководителя в закрытом году', async () => {
    const closedClass = await seedClass(closedYearId);

    await createClass(
      {
        classNumber: 6,
        academicYearId: closedYearId,
        homeroomTeacherId: missingUuid,
      },
      'deputy',
    ).expect(409, {
      statusCode: 409,
      message: 'Нельзя создавать классы в закрытом учебном году',
      error: 'Conflict',
    });

    await updateHomeroomTeacher(
      closedClass.id,
      { homeroomTeacherId: teacher.id },
      'deputy',
    ).expect(409, {
      statusCode: 409,
      message: 'Нельзя изменять классы в закрытом учебном году',
      error: 'Conflict',
    });

    expect(await getClassRows(closedYearId)).toEqual([closedClass]);
  });

  it.each(['создание класса', 'смена руководителя'])(
    'возвращает 409, если при закрытии года выполняется %s',
    async (operation) => {
      const existingClass = await seedClass(currentYearId);

      onTestFinished(async () => {
        await db
          .update(academic_years)
          .set({ status: 'current' })
          .where(eq(academic_years.id, currentYearId));
      });

      const creating = operation === 'создание класса';
      const classRequest = creating
        ? createClass(
            { classNumber: 6, academicYearId: currentYearId },
            'deputy',
          )
        : updateHomeroomTeacher(
            existingClass.id,
            { homeroomTeacherId: teacher.id },
            'deputy',
          );

      await runWithLock(
        db,
        (tx) =>
          tx
            .update(academic_years)
            .set({ status: 'closed' })
            .where(eq(academic_years.id, currentYearId)),
        [
          classRequest.expect(409, {
            statusCode: 409,
            message: creating
              ? 'Нельзя создавать классы в закрытом учебном году'
              : 'Нельзя изменять классы в закрытом учебном году',
            error: 'Conflict',
          }),
        ],
      );
      expect(await getClassRows(currentYearId)).toEqual([existingClass]);
    },
    10_000,
  );

  it('отклоняет создание класса и смену руководителя при снятии роли учителя после первой проверки', async () => {
    const { id } = await app.get(UsersRepository).createWithRoles(
      {
        email: 'classes-dismissed@school.test',
        password_hash: 'unused',
        name: 'Ирина',
        last_name: 'Белова',
      },
      ['teacher'],
    );
    onTestFinished(() => deleteUsersByIds(db, [id]));
    const { id: classId } = await seedClass(currentYearId);
    const before = await getClassRows(currentYearId);
    const assignment = { homeroomTeacherId: id };
    const responses = await runWithLock(
      db,
      async (tx) => {
        await lockAcademicYear(currentYearId)(tx);
        await tx
          .delete(users_roles)
          .where(
            and(eq(users_roles.user_id, id), eq(users_roles.role, 'teacher')),
          );
      },
      [
        createClass(
          { ...assignment, academicYearId: currentYearId, classNumber: 6 },
          'director',
        ),
        updateHomeroomTeacher(classId, assignment, 'director'),
      ],
    );
    for (const response of responses) {
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        statusCode: 400,
        message: 'Учитель не найден',
        error: 'Bad Request',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getClassRows(currentYearId)).toEqual(before);
  });

  it.each([0, 12])(
    'база отклоняет номер класса %i при прямой записи',
    async (classNumber) => {
      await expect(
        db.insert(classes).values({
          class_number: classNumber,
          academic_year_id: currentYearId,
        }),
      ).rejects.toMatchObject({
        cause: { code: '23514', constraint: 'classes_class_number_range' },
      });

      expect(await getClassRows(currentYearId)).toEqual([]);
    },
  );
});
