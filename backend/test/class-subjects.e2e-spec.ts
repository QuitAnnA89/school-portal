import type { CreateClassSubjectDto } from '@/features/class-subjects/dto/index.js';
import type { ClassSubjectTeacherResponse } from '@/features/class-subjects/interfaces/index.js';
import type { SubjectResponse } from '@/features/subjects/interfaces/index.js';
import { UsersRepository } from '@/features/users/index.js';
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
  const getClassSubjects = (classId: string, role?: Role) =>
    http().get(path(classId)).set('Authorization', auth(role));
  const createClassSubject = (classId: string, body: object, role?: Role) =>
    http().post(path(classId)).set('Authorization', auth(role)).send(body);
  const updateClassSubject = (
    classId: string,
    id: number | string,
    body: object,
    role?: Role,
  ) =>
    http()
      .patch(`${path(classId)}/${id}`)
      .set('Authorization', auth(role))
      .send(body);
  const deleteClassSubject = (
    classId: string,
    id: number | string,
    role?: Role,
  ) =>
    http()
      .delete(`${path(classId)}/${id}`)
      .set('Authorization', auth(role));

  const getClassSubjectRows = (classId: string) =>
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
    const classPath = path(draft);
    const before = await getClassSubjectRows(draft);
    const [{ id }] = before;
    const body = { subjectId: algebra.id, lessonsPerWeek: 2 };
    const changes = { lessonsPerWeek: 4, teacherId: teacher.id };
    for (const pending of [
      http().get(classPath),
      http().post(classPath).send(body),
      http().patch(`${classPath}/${id}`).send(changes),
      http().delete(`${classPath}/${id}`),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const pending of [
      getClassSubjects(classId, 'student'),
      ...(['teacher', 'admin'] as const).flatMap((role) => [
        createClassSubject(draft, body, role),
        updateClassSubject(draft, id, changes, role),
        deleteClassSubject(draft, id, role),
      ]),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getClassSubjectRows(draft)).toEqual(before);
  });

  it('добавляет предмет в черновик и сортирует список по русскому алфавиту', async () => {
    const [genre, hedgehog] = await db
      .insert(subjects)
      .values([{ name: 'Жанр' }, { name: 'ёж' }])
      .returning({ id: subjects.id, name: subjects.name });
    const subjectIds = [genre.id, hedgehog.id];
    onTestFinished(async () => {
      await db
        .delete(class_subjects)
        .where(inArray(class_subjects.subject_id, subjectIds));
      await db.delete(subjects).where(inArray(subjects.id, subjectIds));
    });
    await db.insert(class_subjects).values({
      class_id: draft,
      subject_id: genre.id,
      lessons_per_week: 2,
    });
    const body = { subjectId: hedgehog.id, lessonsPerWeek: 20 };
    const created = await createClassSubject(draft, body, 'deputy').expect(201);
    const [biologyRow, genreRow, hedgehogRow] =
      await getClassSubjectRows(draft);
    const base = { classId: draft, teacher: null };
    const added = {
      ...base,
      id: hedgehogRow.id,
      subject: hedgehog,
      lessonsPerWeek: 20,
    };
    expect(created.body).toEqual(added);
    await getClassSubjects(draft, 'director').expect(200, [
      { ...base, id: biologyRow.id, subject: biology, lessonsPerWeek: 2 },
      added,
      { ...base, id: genreRow.id, subject: genre, lessonsPerWeek: 2 },
    ]);
  });

  it('запрещает учителю и администратору читать черновик и архив', async () => {
    for (const role of ['teacher', 'admin'] as const) {
      for (const id of [draft, closed]) {
        await getClassSubjects(id, role).expect(403, {
          statusCode: 403,
          message: 'Нет доступа к предметам классов этого учебного года',
          error: 'Forbidden',
        });
      }
    }
  });

  it('не меняет предметы в закрытом году даже по запросу директора', async () => {
    const before = await getClassSubjectRows(closed);
    for (const pending of [
      createClassSubject(closed, { subjectId: biology.id, lessonsPerWeek: 2 }),
      updateClassSubject(closed, closedSubjectId, { lessonsPerWeek: 4 }),
      deleteClassSubject(closed, closedSubjectId, 'director'),
    ]) {
      await pending.expect(409, {
        statusCode: 409,
        message: 'Нельзя изменять предметы классов в закрытом учебном году',
        error: 'Conflict',
      });
    }
    expect(await getClassSubjectRows(closed)).toEqual(before);
  });

  it('создаёт, меняет, скрывает и восстанавливает предмет класса с прежним id', async () => {
    const body = { subjectId: algebra.id, lessonsPerWeek: 1 };
    const created = await createClassSubject(classId, body).expect(201);
    const [row] = await getClassSubjectRows(classId);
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
    await updateClassSubject(classId, row.id, assignment, 'director').expect(
      200,
      assigned,
    );
    const changed = { ...assigned, lessonsPerWeek: 6 };
    await updateClassSubject(classId, row.id, { lessonsPerWeek: 6 }).expect(
      200,
      changed,
    );
    await updateClassSubject(
      classId,
      row.id,
      { teacherId: null },
      'director',
    ).expect(200, {
      ...changed,
      teacher: null,
    });

    await deleteClassSubject(classId, row.id, 'deputy').expect(204, '');
    await getClassSubjects(classId, 'teacher').expect(200, []);
    expect(await getClassSubjectRows(classId)).toEqual([
      { ...row, lessonsPerWeek: 6, deletedAt: expect.any(Date) },
    ]);

    for (const pending of [
      updateClassSubject(classId, row.id, { teacherId: missingUuid }),
      deleteClassSubject(classId, row.id),
      updateClassSubject(classId, closedSubjectId, { lessonsPerWeek: 4 }),
      deleteClassSubject(classId, closedSubjectId),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Предмет класса не найден',
        error: 'Not Found',
      });
    }

    const restore = { subjectId: algebra.id, ...assignment };
    await createClassSubject(classId, restore).expect(201, assigned);
    await getClassSubjects(classId, 'teacher').expect(200, [assigned]);
    await getClassSubjects(classId, 'admin').expect(200, [assigned]);
  });

  it('возвращает 400 при неверных полях, ссылках и ID', async () => {
    const base = { subjectId: biology.id, lessonsPerWeek: 2 };
    await createClassSubject(classId, { ...base, subjectId: missingId }).expect(
      400,
      {
        statusCode: 400,
        message: 'Предмет не найден',
        error: 'Bad Request',
      },
    );
    await createClassSubject(classId, {
      ...base,
      teacherId: missingUuid,
    }).expect(400, {
      statusCode: 400,
      message: 'Учитель не найден',
      error: 'Bad Request',
    });
    const nonTeacher = { ...base, teacherId: users.admin.id };
    await createClassSubject(classId, nonTeacher).expect(400, {
      statusCode: 400,
      message: 'Вести предмет может только учитель',
      error: 'Bad Request',
    });
    for (const lessonsPerWeek of [0, 21, null]) {
      await createClassSubject(classId, { ...base, lessonsPerWeek }).expect(
        400,
      );
      await updateClassSubject(classId, missingId, { lessonsPerWeek }).expect(
        400,
      );
    }
    await updateClassSubject(classId, missingId, {}).expect(400, {
      statusCode: 400,
      message: 'Нужно передать lessonsPerWeek или teacherId',
      error: 'Bad Request',
    });
    await updateClassSubject(classId, missingId, {
      teacherId: 'not-a-uuid',
    }).expect(400);
    await getClassSubjects('abc').expect(400);
    for (const badId of ['abc', '0', '2147483648']) {
      await updateClassSubject(classId, badId, { lessonsPerWeek: 2 }).expect(
        400,
      );
    }
    await deleteClassSubject(classId, '1.5').expect(400);
    await createClassSubject(classId, { ...base, subjectId: 'abc' }).expect(
      400,
    );
  });

  it('возвращает 404 для отсутствующего класса', async () => {
    for (const pending of [
      getClassSubjects(missingUuid),
      createClassSubject(missingUuid, {
        subjectId: biology.id,
        lessonsPerWeek: 2,
      }),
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
    const before = await getClassSubjectRows(raceClose);
    onTestFinished(async () => {
      await db
        .update(academic_years)
        .set({ status: 'current' })
        .where(eq(academic_years.id, currentYearId));
    });

    const responses = await runWithLock(
      db,
      (tx) =>
        tx
          .update(academic_years)
          .set({ status: 'closed' })
          .where(eq(academic_years.id, currentYearId)),
      [
        createClassSubject(raceClose, {
          subjectId: algebra.id,
          lessonsPerWeek: 3,
        }),
        updateClassSubject(raceClose, before[0].id, { lessonsPerWeek: 4 }),
        deleteClassSubject(raceClose, before[0].id),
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
    expect(await getClassSubjectRows(raceClose)).toEqual(before);
  }, 10_000);

  it('отклоняет создание и изменение предмета при снятии роли учителя после первой проверки', async () => {
    const { id } = await app.get(UsersRepository).createWithRoles(
      {
        email: 'class-subjects-dismissed@school.test',
        password_hash: 'unused',
        name: 'Ирина',
        last_name: 'Белова',
      },
      ['teacher'],
    );
    onTestFinished(async () => {
      await db
        .update(class_subjects)
        .set({ teacher_id: null })
        .where(eq(class_subjects.teacher_id, id));
      await db
        .delete(class_subjects)
        .where(
          and(
            eq(class_subjects.class_id, raceClose),
            eq(class_subjects.subject_id, algebra.id),
          ),
        );
      await deleteUsersByIds(db, [id]);
    });
    const before = await getClassSubjectRows(raceClose);
    const [, currentYearId] = yearIds;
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
        createClassSubject(raceClose, {
          subjectId: algebra.id,
          lessonsPerWeek: 3,
          teacherId: id,
        }),
        updateClassSubject(raceClose, before[0].id, { teacherId: id }),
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
    expect(await getClassSubjectRows(raceClose)).toEqual(before);
  });

  it.each(['удаление → назначение', 'назначение → удаление'])(
    'выполняет только первую операцию в гонке «%s»',
    async (order) => {
      const deleteFirst = order === 'удаление → назначение';
      const [subject] = await db
        .insert(subjects)
        .values({ name: 'Астрономия' })
        .returning({ id: subjects.id, name: subjects.name });
      onTestFinished(async () => {
        await db
          .delete(class_subjects)
          .where(eq(class_subjects.subject_id, subject.id));
        await db.delete(subjects).where(eq(subjects.id, subject.id));
      });

      const remove = http()
        .delete(`/subjects/${subject.id}`)
        .set('Authorization', auth('director'));
      const assign = createClassSubject(raceCreate, {
        subjectId: subject.id,
        lessonsPerWeek: 4,
      }).expect('Content-Type', /json/);
      const [first] = await runInLockQueue(
        db,
        (tx) =>
          tx
            .select({ id: subjects.id })
            .from(subjects)
            .where(eq(subjects.id, subject.id))
            .for('update'),
        deleteFirst
          ? [
              remove.expect(204, ''),
              assign.expect(400, {
                statusCode: 400,
                message: 'Предмет не найден',
                error: 'Bad Request',
              }),
            ]
          : [
              assign.expect(201),
              remove.expect('Content-Type', /json/).expect(409, {
                statusCode: 409,
                message: 'Запись используется, её нельзя удалить',
                error: 'Conflict',
              }),
            ],
      );

      const subjectRows = await db
        .select({ id: subjects.id, name: subjects.name })
        .from(subjects)
        .where(eq(subjects.id, subject.id));
      const assignments = (await getClassSubjectRows(raceCreate)).filter(
        (row) => row.subjectId === subject.id,
      );
      if (deleteFirst) {
        expect(first.get('Content-Type')).toBeUndefined();
        expect(subjectRows).toEqual([]);
        expect(assignments).toEqual([]);
        return;
      }

      expect(subjectRows).toEqual([subject]);
      expect(assignments).toEqual([
        {
          id: expect.any(Number),
          subjectId: subject.id,
          teacherId: null,
          lessonsPerWeek: 4,
          deletedAt: null,
        },
      ]);
      expect(first.body).toEqual({
        id: assignments[0].id,
        classId: raceCreate,
        subject,
        teacher: null,
        lessonsPerWeek: 4,
      });
    },
    10_000,
  );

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
        db,
        lockTable(class_subjects),
        payloads.map((body) => createClassSubject(raceClassId, body)),
      );
      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      const winnerIndex = responses.findIndex(({ status }) => status === 201);
      const expected = payloads[winnerIndex];
      const rows = await getClassSubjectRows(raceClassId);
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
