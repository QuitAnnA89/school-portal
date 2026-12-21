import type { CreateClassSubjectDto } from '@/features/class-subjects/dto/index.js';
import type { ClassSubjectTeacherResponse } from '@/features/class-subjects/interfaces/index.js';
import type { SubjectResponse } from '@/features/subjects/interfaces/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_subjects,
  classes,
  type Role,
  subjects,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  type TestUsers,
} from './utils/index.js';

const missingUuid = '00000000-0000-4000-8000-000000000000';
const missingId = 999_999;

describe('Предметы классов (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let teacher: ClassSubjectTeacherResponse;
  let algebra: SubjectResponse;
  let biology: SubjectResponse;
  let yearIds: number[];
  let draft: string;
  let closed: string;
  let classId: string;
  let raceCreate: string;
  let raceRestore: string;
  let raceClose: string;
  let closedSubjectId: number;
  let restoreSubjectId: number;

  const http = () => request(app.getHttpServer());
  const path = (classId: string) => `/classes/${classId}/subjects`;
  const auth = (role: Role = 'deputy') => `Bearer ${users[role].accessToken}`;
  const getSubjects = (classId: string, role?: Role) =>
    http().get(path(classId)).set('Authorization', auth(role));
  const create = (classId: string, body: object, role?: Role) =>
    http().post(path(classId)).set('Authorization', auth(role)).send(body);
  const update = (
    classId: string,
    id: number | string,
    body: object,
    role?: Role,
  ) =>
    http()
      .patch(`${path(classId)}/${id}`)
      .set('Authorization', auth(role))
      .send(body);
  const remove = (classId: string, id: number | string, role?: Role) =>
    http()
      .delete(`${path(classId)}/${id}`)
      .set('Authorization', auth(role));

  const getRows = (classId: string) =>
    db
      .select({
        id: class_subjects.id,
        subjectId: class_subjects.subject_id,
        teacherId: class_subjects.teacher_id,
        lessonsPerWeek: class_subjects.lessons_per_week,
        deletedAt: class_subjects.deleted_at,
      })
      .from(class_subjects)
      .where(eq(class_subjects.class_id, classId))
      .orderBy(class_subjects.id);

  const runWithLock = async (lock: SQL, requests: request.Test[]) => {
    let completed = Promise.resolve<PromiseSettledResult<Response>[]>([]);
    try {
      await db.transaction(async (tx) => {
        await tx.execute(lock);
        completed = Promise.allSettled(
          requests.map((req) =>
            req.timeout({ deadline: 6000 }).expect('Content-Type', /json/),
          ),
        );
        // Отпускаем блокировку, когда каждый запрос действительно ждёт её в БД.
        await vi.waitFor(
          async () => {
            const { rows } = await tx.execute(sql`
              SELECT DISTINCT pid FROM pg_locks
              WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            `);
            expect(rows).toHaveLength(requests.length);
          },
          { timeout: 3000 },
        );
      });
    } finally {
      // Даже при откате транзакции запросы должны завершиться до очистки данных.
      await completed;
    }

    return (await completed).map((result) => {
      if (result.status === 'rejected') {
        const error: unknown = result.reason;
        throw error;
      }
      return result.value;
    });
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'class-subjects');
    await db.insert(users_roles).values({
      user_id: users.parent.id,
      role: 'teacher',
    });
    teacher = {
      id: users.teacher.id,
      lastName: 'Иванова',
      name: 'Анна',
      middleName: 'Сергеевна',
    };

    const [closedYear, currentYear, draftYear] = await db
      .insert(academic_years)
      .values([
        { start_year: 2044, status: 'closed' },
        { start_year: 2045, status: 'current' },
        { start_year: 2046, status: 'draft' },
      ])
      .returning({ id: academic_years.id });
    yearIds = [closedYear.id, currentYear.id, draftYear.id];

    [biology, algebra] = await db
      .insert(subjects)
      .values([{ name: 'Биология' }, { name: 'алгебра' }])
      .returning({ id: subjects.id, name: subjects.name });

    const classRows = await db
      .insert(classes)
      .values([
        { class_number: 1, academic_year_id: draftYear.id },
        { class_number: 1, academic_year_id: closedYear.id },
        { class_number: 1, academic_year_id: currentYear.id },
        { class_number: 2, academic_year_id: currentYear.id },
        { class_number: 3, academic_year_id: currentYear.id },
        { class_number: 4, academic_year_id: currentYear.id },
      ])
      .returning({ id: classes.id });
    [draft, closed, classId, raceCreate, raceRestore, raceClose] =
      classRows.map(({ id }) => id);

    const links = await db
      .insert(class_subjects)
      .values([
        { class_id: draft, subject_id: biology.id, lessons_per_week: 2 },
        { class_id: closed, subject_id: algebra.id, lessons_per_week: 2 },
        {
          class_id: raceRestore,
          subject_id: algebra.id,
          lessons_per_week: 2,
          deleted_at: new Date(),
        },
        { class_id: raceClose, subject_id: biology.id, lessons_per_week: 2 },
      ])
      .returning({ id: class_subjects.id });
    [, closedSubjectId, restoreSubjectId] = links.map(({ id }) => id);
  });

  afterAll(async () => {
    const subjectIds = [algebra.id, biology.id];
    await db
      .delete(class_subjects)
      .where(inArray(class_subjects.subject_id, subjectIds));
    await db.delete(classes).where(inArray(classes.academic_year_id, yearIds));
    await db.delete(subjects).where(inArray(subjects.id, subjectIds));
    await db.delete(academic_years).where(inArray(academic_years.id, yearIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('требует входа и проверяет роли на маршрутах', async () => {
    const classPath = path(classId);
    const body = { subjectId: biology.id, lessonsPerWeek: 2 };
    for (const pending of [
      http().get(classPath),
      http().post(classPath).send(body),
      http().patch(`${classPath}/${missingId}`).send({ lessonsPerWeek: 4 }),
      http().delete(`${classPath}/${missingId}`),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const pending of [
      getSubjects(classId, 'student'),
      create(classId, body, 'teacher'),
      update(classId, missingId, { lessonsPerWeek: 4 }, 'teacher'),
      remove(classId, missingId, 'teacher'),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
  });

  it('добавляет предмет в черновик и сортирует список без учёта регистра', async () => {
    const body = { subjectId: algebra.id, lessonsPerWeek: 20 };
    const created = await create(draft, body, 'admin').expect(201);
    const [biologyRow, algebraRow] = await getRows(draft);
    const base = { classId: draft, teacher: null };
    const added = {
      ...base,
      id: algebraRow.id,
      subject: algebra,
      lessonsPerWeek: 20,
    };
    expect(created.body).toEqual(added);
    await getSubjects(draft, 'admin').expect(200, [
      added,
      { ...base, id: biologyRow.id, subject: biology, lessonsPerWeek: 2 },
    ]);
  });

  it('запрещает учителю читать черновик и архив', async () => {
    for (const id of [draft, closed]) {
      await getSubjects(id, 'teacher').expect(403, {
        statusCode: 403,
        message: 'Нет доступа к предметам классов этого учебного года',
        error: 'Forbidden',
      });
    }
  });

  it('не меняет предметы в закрытом году даже по запросу администратора', async () => {
    const before = await getRows(closed);
    for (const pending of [
      create(closed, { subjectId: biology.id, lessonsPerWeek: 2 }),
      update(closed, closedSubjectId, { lessonsPerWeek: 4 }),
      remove(closed, closedSubjectId, 'admin'),
    ]) {
      await pending.expect(409, {
        statusCode: 409,
        message: 'Нельзя изменять предметы классов в закрытом учебном году',
        error: 'Conflict',
      });
    }
    expect(await getRows(closed)).toEqual(before);
  });

  it('создаёт, меняет, скрывает и восстанавливает предмет класса с прежним id', async () => {
    const body = { subjectId: algebra.id, lessonsPerWeek: 1 };
    const created = await create(classId, body).expect(201);
    const [row] = await getRows(classId);
    const base = { id: row.id, classId, subject: algebra };
    expect(created.body).toEqual({ ...base, lessonsPerWeek: 1, teacher: null });

    const assignment = { lessonsPerWeek: 5, teacherId: users.parent.id };
    const assigned = {
      ...base,
      lessonsPerWeek: 5,
      teacher: {
        id: users.parent.id,
        lastName: 'Петрова',
        name: 'Мария',
        middleName: 'Ивановна',
      },
    };
    await update(classId, row.id, assignment, 'director').expect(200, assigned);
    const changed = { ...assigned, lessonsPerWeek: 6 };
    await update(classId, row.id, { lessonsPerWeek: 6 }).expect(200, changed);
    await update(classId, row.id, { teacherId: null }, 'admin').expect(200, {
      ...changed,
      teacher: null,
    });

    await remove(classId, row.id, 'admin').expect(204, '');
    await getSubjects(classId, 'teacher').expect(200, []);
    expect(await getRows(classId)).toEqual([
      { ...row, lessonsPerWeek: 6, deletedAt: expect.any(Date) },
    ]);

    for (const pending of [
      update(classId, row.id, { teacherId: missingUuid }),
      remove(classId, row.id),
      update(classId, closedSubjectId, { lessonsPerWeek: 4 }),
      remove(classId, closedSubjectId),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Предмет класса не найден',
        error: 'Not Found',
      });
    }

    const restore = { subjectId: algebra.id, ...assignment };
    await create(classId, restore).expect(201, assigned);
    await getSubjects(classId, 'teacher').expect(200, [assigned]);
  });

  it('возвращает 400 при неверных полях, ссылках и ID', async () => {
    const base = { subjectId: biology.id, lessonsPerWeek: 2 };
    await create(classId, { ...base, subjectId: missingId }).expect(400, {
      statusCode: 400,
      message: 'Предмет не найден',
      error: 'Bad Request',
    });
    await create(classId, { ...base, teacherId: missingUuid }).expect(400, {
      statusCode: 400,
      message: 'Учитель не найден',
      error: 'Bad Request',
    });
    const nonTeacher = { ...base, teacherId: users.admin.id };
    await create(classId, nonTeacher).expect(400, {
      statusCode: 400,
      message: 'Вести предмет может только учитель',
      error: 'Bad Request',
    });
    for (const lessonsPerWeek of [0, 21, null]) {
      await create(classId, { ...base, lessonsPerWeek }).expect(400);
      await update(classId, missingId, { lessonsPerWeek }).expect(400);
    }
    await update(classId, missingId, {}).expect(400, {
      statusCode: 400,
      message: 'Нужно передать lessonsPerWeek или teacherId',
      error: 'Bad Request',
    });
    await update(classId, missingId, { teacherId: 'not-a-uuid' }).expect(400);
    await getSubjects('abc').expect(400);
    for (const badId of ['abc', '0', '2147483648']) {
      await update(classId, badId, { lessonsPerWeek: 2 }).expect(400);
    }
    await remove(classId, '1.5').expect(400);
    await create(classId, { ...base, subjectId: 'abc' }).expect(400);
  });

  it('возвращает 404 для отсутствующего класса', async () => {
    for (const pending of [
      getSubjects(missingUuid),
      create(missingUuid, { subjectId: biology.id, lessonsPerWeek: 2 }),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Класс не найден',
        error: 'Not Found',
      });
    }
  });

  it('отклоняет все три записи, если год закрывается после первой проверки', async () => {
    const [, currentYearId] = yearIds;
    const before = await getRows(raceClose);
    onTestFinished(async () => {
      await db
        .update(academic_years)
        .set({ status: 'current' })
        .where(eq(academic_years.id, currentYearId));
    });

    const responses = await runWithLock(
      sql`UPDATE academic_years SET status = 'closed' WHERE id = ${currentYearId}`,
      [
        create(raceClose, { subjectId: algebra.id, lessonsPerWeek: 3 }),
        update(raceClose, before[0].id, { lessonsPerWeek: 4 }),
        remove(raceClose, before[0].id),
      ],
    );
    for (const response of responses) {
      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        statusCode: 409,
        message: 'Нельзя изменять предметы классов в закрытом учебном году',
        error: 'Conflict',
      });
    }
    expect(await getRows(raceClose)).toEqual(before);
  }, 10_000);

  it.each(['создания', 'восстановления'])(
    'две одновременные попытки %s оставляют одну строку и ответы 201 и 409',
    async (action) => {
      const restore = action === 'восстановления';
      const raceClassId = restore ? raceRestore : raceCreate;
      const subject = restore ? algebra : biology;
      const payloads: CreateClassSubjectDto[] = [
        { subjectId: subject.id, lessonsPerWeek: 4 },
        { subjectId: subject.id, lessonsPerWeek: 5, teacherId: teacher.id },
      ];
      const responses = await runWithLock(
        sql`LOCK TABLE class_subjects IN EXCLUSIVE MODE`,
        payloads.map((body) => create(raceClassId, body)),
      );
      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      const winnerIndex = responses.findIndex(({ status }) => status === 201);
      const expected = payloads[winnerIndex];
      const rows = await getRows(raceClassId);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({
        subjectId: subject.id,
        lessonsPerWeek: expected.lessonsPerWeek,
        teacherId: expected.teacherId ?? null,
        deletedAt: null,
      });
      if (restore) expect(row.id).toBe(restoreSubjectId);
      expect(responses[winnerIndex].body).toEqual({
        id: row.id,
        classId: raceClassId,
        subject,
        lessonsPerWeek: expected.lessonsPerWeek,
        teacher: expected.teacherId ? teacher : null,
      });
      expect(responses.find(({ status }) => status === 409)?.body).toEqual({
        statusCode: 409,
        message: 'Такой предмет уже есть в этом классе',
        error: 'Conflict',
      });
    },
    10_000,
  );
});
