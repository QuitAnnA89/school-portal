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
import { eq, inArray, sql } from 'drizzle-orm';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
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
  const updateTeacher = (classId: string, body: object, role: Role) =>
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
        { start_year: 2032, status: 'current' },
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

  it('запрещает ученику читать список, а учителю изменять классы', async () => {
    const existing = await seedClass(currentYearId);
    for (const pending of [
      getClasses(currentYearId, 'student'),
      createClass({ classNumber: 1, academicYearId: currentYearId }, 'teacher'),
      updateTeacher(existing.id, { homeroomTeacherId: teacher.id }, 'teacher'),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getClassRows(currentYearId)).toEqual([existing]);
  });

  it('сортирует классы по номерам и ограничивает чтение учителя текущим годом', async () => {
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

    await getClasses(currentYearId, 'teacher').expect(200, [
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
    ]);

    for (const yearId of [draftYearId, closedYearId]) {
      await getClasses(yearId, 'teacher').expect(403, {
        statusCode: 403,
        message: 'Нет доступа к классам этого учебного года',
        error: 'Forbidden',
      });
    }
    for (const role of ['director', 'admin'] as const) {
      await getClasses(closedYearId, role).expect(200, []);
    }
  });

  it('разрешает одному учителю руководить классами в разных годах', async () => {
    for (const [academicYearId, role] of [
      [currentYearId, 'deputy'],
      [draftYearId, 'admin'],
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
      [secondTeacher, 'admin'],
      [null, 'deputy'],
    ] as const) {
      const homeroomTeacherId = homeroomTeacher?.id ?? null;
      await updateTeacher(row.id, { homeroomTeacherId }, role).expect(200, {
        ...schoolClass,
        homeroomTeacher,
      });
      expect(await getClassRows(currentYearId)).toEqual([
        { ...row, homeroomTeacherId },
      ]);
    }
  });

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

      await updateTeacher(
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
    await updateTeacher(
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
    await updateTeacher(
      'not-a-uuid',
      { homeroomTeacherId: null },
      'deputy',
    ).expect(400);
    await updateTeacher(existing.id, {}, 'deputy').expect(400);
    expect(await getClassRows(currentYearId)).toEqual([existing]);
  });

  it('возвращает 400, если руководителем назначают ученика или неизвестного пользователя', async () => {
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

    const assignment = { homeroomTeacherId: users.student.id };
    for (const pending of [
      createClass({ ...body, ...assignment }, 'deputy'),
      updateTeacher(existing.id, assignment, 'deputy'),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: 'Классным руководителем может быть только учитель',
        error: 'Bad Request',
      });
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
      updateTeacher(class6.id, assignment, 'deputy'),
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

    await updateTeacher(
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

      let response: Promise<Response> | undefined;
      try {
        await db.transaction(async (tx) => {
          await tx
            .update(academic_years)
            .set({ status: 'closed' })
            .where(eq(academic_years.id, currentYearId));

          const classRequest =
            operation === 'создание класса'
              ? createClass(
                  { classNumber: 6, academicYearId: currentYearId },
                  'deputy',
                )
              : updateTeacher(
                  existingClass.id,
                  { homeroomTeacherId: teacher.id },
                  'deputy',
                );
          response = classRequest
            .timeout({ deadline: 4000 })
            .then((res) => res);

          // Запрос должен дождаться коммита, прежде чем читать статус года.
          await vi.waitFor(
            async () => {
              const { rows } = await tx.execute(sql`
              SELECT DISTINCT pid FROM pg_locks
              WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            `);
              expect(rows).toHaveLength(1);
            },
            { timeout: 2000 },
          );
        });
      } finally {
        // Запрос завершится после коммита или отката, до очистки данных теста.
        await response;
      }

      const result = await response;
      expect(result?.status).toBe(409);
      expect(result?.body).toEqual({
        statusCode: 409,
        message:
          operation === 'создание класса'
            ? 'Нельзя создавать классы в закрытом учебном году'
            : 'Нельзя изменять классы в закрытом учебном году',
        error: 'Conflict',
      });
      expect(await getClassRows(currentYearId)).toEqual([existingClass]);
    },
  );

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
