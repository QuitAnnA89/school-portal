import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_subjects,
  classes,
  grade_type_subjects,
  grade_types,
  type Role,
  subjects,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq, inArray, notInArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  lockTable,
  runAfterLoginBlock,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

describe('Предметы (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let originalSubjectIds: number[];
  let testYearId: number;
  let testClassId: string;
  let testGradeTypeId: number;

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const getSubjects = (role: Role) =>
    http().get('/subjects').set('Authorization', auth(role));
  const createSubject = (body: object, role: Role) =>
    http().post('/subjects').set('Authorization', auth(role)).send(body);
  const updateSubject = (id: number | string, body: object, role: Role) =>
    http().patch(`/subjects/${id}`).set('Authorization', auth(role)).send(body);
  const deleteSubject = (id: number | string, role: Role) =>
    http().delete(`/subjects/${id}`).set('Authorization', auth(role));

  const subjectFields = { id: subjects.id, name: subjects.name };
  const getSubjectRows = () =>
    db
      .select(subjectFields)
      .from(subjects)
      .where(notInArray(subjects.id, originalSubjectIds))
      .orderBy(subjects.id);

  const seedSubjects = (...names: string[]) =>
    db
      .insert(subjects)
      .values(names.map((name) => ({ name })))
      .returning(subjectFields);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);

    const existing = await db.select({ id: subjects.id }).from(subjects);
    originalSubjectIds = existing.map((row) => row.id);

    users = await createTestUsers(app, 'subjects');

    const [year] = await db
      .insert(academic_years)
      .values({ start_year: 2041, status: 'closed' })
      .returning({ id: academic_years.id });
    testYearId = year.id;

    const [schoolClass] = await db
      .insert(classes)
      .values({ class_number: 5, academic_year_id: testYearId })
      .returning({ id: classes.id });
    testClassId = schoolClass.id;

    const [gradeType] = await db
      .insert(grade_types)
      .values({ name: 'Предметы-тест-диктант', weight: 1 })
      .returning({ id: grade_types.id });
    testGradeTypeId = gradeType.id;
  });

  afterEach(async () => {
    const ids = (await getSubjectRows()).map(({ id }) => id);
    if (ids.length === 0) return;
    await db
      .delete(class_subjects)
      .where(inArray(class_subjects.subject_id, ids));
    await db
      .delete(grade_type_subjects)
      .where(inArray(grade_type_subjects.subject_id, ids));
    await db.delete(subjects).where(inArray(subjects.id, ids));
  });

  afterAll(async () => {
    await db.delete(classes).where(eq(classes.id, testClassId));
    await db.delete(grade_types).where(eq(grade_types.id, testGradeTypeId));
    await db.delete(academic_years).where(eq(academic_years.id, testYearId));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('требует входа, запрещает чтение ученику и изменение учителю и администратору', async () => {
    const [subject] = await seedSubjects('Математика');
    const body = { name: 'Физика' };
    for (const pending of [
      http().get('/subjects'),
      http().post('/subjects').send(body),
      http().patch(`/subjects/${subject.id}`).send(body),
      http().delete(`/subjects/${subject.id}`),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    for (const pending of [
      getSubjects('student'),
      ...(['teacher', 'admin'] as const).flatMap((role) => [
        createSubject(body, role),
        updateSubject(subject.id, body, role),
        deleteSubject(subject.id, role),
      ]),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
    expect(await getSubjectRows()).toEqual([subject]);
  });

  it('возвращает пустой список, когда предметов в справочнике нет', async () => {
    await getSubjects('teacher').expect(200, []);
  });

  it('возвращает предметы по русскому алфавиту без учёта регистра', async () => {
    const [genre, hedgehog, plainHedgehog, algebra] = await seedSubjects(
      'Жанр',
      'ёж',
      'Еж',
      'алгебра',
    );

    for (const role of ['teacher', 'deputy', 'director', 'admin'] as const) {
      await getSubjects(role).expect(200, [
        algebra,
        plainHedgehog,
        hedgehog,
        genre,
      ]);
    }
  });

  it('завуч создаёт и удаляет предмет, директор переименовывает', async () => {
    const name = '\t\u00A0 МаТеМаТиКа \n';
    const created = await createSubject({ name }, 'deputy').expect(201);
    const rows = await getSubjectRows();
    expect(rows).toEqual([{ id: expect.any(Number), name: 'МаТеМаТиКа' }]);
    const [row] = rows;
    expect(created.body).toEqual(row);

    const [keep] = await seedSubjects('Оставить');
    const longName = `${'а'.repeat(99)}Б`;
    const renamed = { id: row.id, name: longName };
    const body = { name: ` ${longName} ` };
    await updateSubject(row.id, body, 'director').expect(200, renamed);
    expect(await getSubjectRows()).toEqual([renamed, keep]);

    await deleteSubject(row.id, 'deputy').expect(204, '');
    expect(await getSubjectRows()).toEqual([keep]);
  });

  it('сохраняет предмет, если во время ожидания переименования директору заблокировали вход', async () => {
    const [subject] = await seedSubjects('Биология');
    const before = await getSubjectRows();
    const denied = await runAfterLoginBlock(
      db,
      lockTable(subjects),
      users.director.id,
      users.admin.id,
      updateSubject(subject.id, { name: 'Ботаника' }, 'director').expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      }),
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getSubjectRows()).toEqual(before);
  }, 10_000);

  it('отклоняет неверные поля и сохраняет исходный предмет', async () => {
    const [subject] = await seedSubjects('Исходный');
    await createSubject({}, 'deputy').expect(400);
    await createSubject({ name: 123 }, 'deputy').expect(400);
    await createSubject({ name: 'Математика', extra: true }, 'deputy').expect(
      400,
    );
    await updateSubject(subject.id, { name: null }, 'deputy').expect(400);

    for (const name of [' \t\n\u00A0', 'а'.repeat(101)]) {
      await createSubject({ name }, 'deputy').expect(400);
      await updateSubject(subject.id, { name }, 'deputy').expect(400);
    }
    expect(await getSubjectRows()).toEqual([subject]);
  });

  it('отклоняет нулевой символ в названии при создании и переименовании', async () => {
    const [subject] = await seedSubjects('Исходный');
    const body = { name: ' Но\u0000вый ' };

    for (const pending of [
      createSubject(body, 'deputy'),
      updateSubject(subject.id, body, 'deputy'),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: ['Название содержит недопустимый символ'],
        error: 'Bad Request',
      });
      expect(await getSubjectRows()).toEqual([subject]);
    }
  });

  it('запрещает повтор названия, но разрешает сменить регистр у того же предмета', async () => {
    const [hedgehog, plainHedgehog] = await seedSubjects('Ёж', 'Еж');

    for (const pending of [
      createSubject({ name: ' ёж ' }, 'deputy'),
      updateSubject(plainHedgehog.id, { name: ' ёж ' }, 'deputy'),
    ]) {
      await pending.expect(409, {
        statusCode: 409,
        message: 'Предмет с таким именем существует',
        error: 'Conflict',
      });
    }
    expect(await getSubjectRows()).toEqual([hedgehog, plainHedgehog]);

    const lowercase = { id: hedgehog.id, name: 'ёж' };
    await updateSubject(hedgehog.id, { name: lowercase.name }, 'deputy').expect(
      200,
      lowercase,
    );
    expect(await getSubjectRows()).toEqual([lowercase, plainHedgehog]);
  });

  it('два одновременных запроса с разным регистром создают один предмет', async () => {
    const attempts = [
      { name: 'География', role: 'director' },
      { name: 'география', role: 'deputy' },
    ] as const;
    const responses = await runWithLock(
      db,
      lockTable(subjects),
      attempts.map(({ name, role }) => createSubject({ name }, role)),
    );
    const statuses = responses
      .map(({ status }) => status)
      .sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const conflict = responses.find(({ status }) => status === 409);
    expect(conflict?.body).toEqual({
      statusCode: 409,
      message: 'Предмет с таким именем существует',
      error: 'Conflict',
    });

    const rows = await getSubjectRows();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    const winnerIndex = responses.findIndex(({ status }) => status === 201);
    expect(row.name).toBe(attempts[winnerIndex].name);
    expect(responses[winnerIndex].body).toEqual(row);
  }, 10_000);

  it('отклоняет неверный ID при изменении и удалении', async () => {
    await updateSubject('abc', { name: 'Новое' }, 'deputy').expect(400);
    await updateSubject('0', { name: 'Новое' }, 'deputy').expect(400);
    await deleteSubject('1.5', 'deputy').expect(400);
    expect(await getSubjectRows()).toEqual([]);
  });

  it('возвращает 404 при изменении или удалении отсутствующего предмета', async () => {
    for (const pending of [
      updateSubject(999_999, { name: 'Новое' }, 'deputy'),
      deleteSubject(999_999, 'deputy'),
    ]) {
      await pending.expect(404, {
        statusCode: 404,
        message: 'Предмет не найден',
        error: 'Not Found',
      });
    }
    expect(await getSubjectRows()).toEqual([]);
  });

  it('запрещает удалять предмет класса даже после мягкого удаления связи', async () => {
    const [subject] = await seedSubjects('Музыка');
    await db.insert(class_subjects).values({
      class_id: testClassId,
      subject_id: subject.id,
      lessons_per_week: 2,
    });
    await deleteSubject(subject.id, 'deputy').expect(409, {
      statusCode: 409,
      message: 'Запись используется, её нельзя удалить',
      error: 'Conflict',
    });
    await db
      .update(class_subjects)
      .set({ deleted_at: new Date() })
      .where(eq(class_subjects.subject_id, subject.id));
    await deleteSubject(subject.id, 'director').expect(409, {
      statusCode: 409,
      message: 'Запись используется, её нельзя удалить',
      error: 'Conflict',
    });
    expect(await getSubjectRows()).toEqual([subject]);
  });

  it('запрещает удалять предмет, связанный с типом оценки', async () => {
    const [subject] = await seedSubjects('Русский язык');
    await db.insert(grade_type_subjects).values({
      grade_type_id: testGradeTypeId,
      subject_id: subject.id,
    });
    await deleteSubject(subject.id, 'director').expect(409, {
      statusCode: 409,
      message: 'Запись используется, её нельзя удалить',
      error: 'Conflict',
    });
    expect(await getSubjectRows()).toEqual([subject]);
  });

  it.each([
    ['', '23514', 'subjects_name_length'],
    ['\tМатематика', '23514', 'subjects_name_trimmed'],
    ['математика', '23505', 'subjects_name_unique'],
  ])(
    'база отклоняет название %j при прямой записи',
    async (name, code, constraint) => {
      const [math] = await seedSubjects('Математика');
      await expect(db.insert(subjects).values({ name })).rejects.toMatchObject({
        cause: { code, constraint },
      });
      expect(await getSubjectRows()).toEqual([math]);
    },
  );
});
