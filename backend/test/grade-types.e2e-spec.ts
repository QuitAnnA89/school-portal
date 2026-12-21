import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  grade_type_subjects,
  grade_types,
  type Role,
  subjects,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

describe('Типы работ (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;
  let originalSubjectIds: number[];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${users[role].accessToken}`;
  const getGradeTypes = (
    role: Role,
    query: Record<string, string | number> = {},
  ) => http().get('/grade-types').set('Authorization', auth(role)).query(query);
  const createSubject = (body: object, role: Role) =>
    http().post('/subjects').set('Authorization', auth(role)).send(body);
  const updateSubject = (id: number, body: object, role: Role) =>
    http().patch(`/subjects/${id}`).set('Authorization', auth(role)).send(body);
  const subjectFields = { id: subjects.id, name: subjects.name };
  const getOwnSubjects = () =>
    db
      .select(subjectFields)
      .from(subjects)
      .where(notInArray(subjects.id, originalSubjectIds))
      .orderBy(subjects.id);
  const getLinks = () =>
    db
      .select({
        subjectId: grade_type_subjects.subject_id,
        gradeTypeId: grade_type_subjects.grade_type_id,
      })
      .from(grade_type_subjects)
      .orderBy(
        grade_type_subjects.subject_id,
        grade_type_subjects.grade_type_id,
      );
  const seedSubjects = (...names: string[]) =>
    db
      .insert(subjects)
      .values(names.map((name) => ({ name })))
      .returning(subjectFields);
  const gradeTypeFields = {
    id: grade_types.id,
    name: grade_types.name,
    isPaired: grade_types.is_paired,
  };
  const fixtures = [
    { name: 'Тест: устный ответ', weight: 1, applies_to_all: true },
    {
      name: 'Тест: парная работа',
      weight: 2,
      is_paired: true,
      applies_to_all: false,
    },
    {
      name: 'Тест: дополнительная одиночная работа',
      weight: 2,
      is_paired: false,
      applies_to_all: false,
    },
  ];
  let types: { id: number; name: string; isPaired: boolean }[];

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    originalSubjectIds = (
      await db.select({ id: subjects.id }).from(subjects)
    ).map(({ id }) => id);
    users = await createTestUsers(app, 'grade-types');
    types = await db
      .insert(grade_types)
      .values(fixtures)
      .returning(gradeTypeFields);
  });

  afterAll(async () => {
    const typeIds = types.map(({ id }) => id);
    await db
      .delete(grade_type_subjects)
      .where(inArray(grade_type_subjects.grade_type_id, typeIds));
    await db
      .delete(subjects)
      .where(notInArray(subjects.id, originalSubjectIds));
    await db.delete(grade_types).where(inArray(grade_types.id, typeIds));
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('показывает сотрудникам весь справочник по ID, включая типы без привязок', async () => {
    for (const role of ['teacher', 'director', 'deputy', 'admin'] as const) {
      await getGradeTypes(role).expect(200, types);
    }
  });

  it('требует входа и разрешённой роли для чтения справочника', async () => {
    await http().get('/grade-types').expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    for (const role of ['student', 'parent'] as const) {
      await getGradeTypes(role).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    }
  });

  it('отклоняет неверные фильтры и возвращает 404 для неизвестного предмета', async () => {
    for (const query of [
      'subjectId=1.5',
      'subjectId=2147483648',
      'subjectId=1&subjectId=2',
      'additionalOnly=1',
      'additionalOnly=true&additionalOnly=false',
      'weight=2',
    ]) {
      await http()
        .get(`/grade-types?${query}`)
        .set('Authorization', auth('teacher'))
        .expect(400);
    }
    await getGradeTypes('teacher', { subjectId: 2_147_483_647 }).expect(404, {
      statusCode: 404,
      message: 'Предмет не найден',
      error: 'Not Found',
    });
  });

  it('создаёт предмет с дополнительными работами, сохраняет их при переименовании и заменяет набор', async () => {
    const [common, paired, unlinked] = types;
    const [other] = await seedSubjects('Тест: другой предмет');
    await db.insert(grade_type_subjects).values({
      subject_id: other.id,
      grade_type_id: unlinked.id,
    });
    const name = 'Тест: французский язык';
    const created = await createSubject(
      {
        name,
        additionalGradeTypeIds: [unlinked.id, paired.id],
      },
      'deputy',
    ).expect(201);
    const subject = (await getOwnSubjects()).find((row) => row.name === name);
    if (subject === undefined)
      throw new Error('Созданный предмет отсутствует в базе');
    expect(created.body).toEqual(subject);

    await getGradeTypes('teacher', {
      subjectId: subject.id,
      additionalOnly: 'false',
    }).expect(200, types);
    await getGradeTypes('teacher', {
      subjectId: subject.id,
      additionalOnly: 'true',
    }).expect(200, [paired, unlinked]);

    const renamed = { id: subject.id, name: 'Тест: французский' };
    await updateSubject(subject.id, { name: renamed.name }, 'admin').expect(
      200,
      renamed,
    );
    await getGradeTypes('teacher', { subjectId: subject.id }).expect(
      200,
      types,
    );
    await updateSubject(
      subject.id,
      { additionalGradeTypeIds: [paired.id] },
      'director',
    ).expect(200, renamed);
    await getGradeTypes('teacher', { subjectId: subject.id }).expect(200, [
      common,
      paired,
    ]);

    await updateSubject(
      subject.id,
      { additionalGradeTypeIds: [] },
      'director',
    ).expect(200, renamed);
    await getGradeTypes('teacher', {
      subjectId: subject.id,
      additionalOnly: 'true',
    }).expect(200, []);
    await getGradeTypes('teacher', { subjectId: other.id }).expect(200, [
      common,
      unlinked,
    ]);
    await getGradeTypes('teacher', { additionalOnly: 'true' }).expect(200, [
      paired,
      unlinked,
    ]);
    expect(await getOwnSubjects()).toContainEqual(renamed);
  });

  it('при двух одновременных заменах оставляет один целый набор работ', async () => {
    const [subject] = await seedSubjects('Тест: два назначения');
    const [, first, second] = types;
    const responses = await runWithLock(
      db,
      sql`LOCK TABLE subjects IN EXCLUSIVE MODE`,
      [
        updateSubject(
          subject.id,
          { additionalGradeTypeIds: [first.id] },
          'director',
        ),
        updateSubject(
          subject.id,
          { additionalGradeTypeIds: [second.id] },
          'deputy',
        ),
      ],
    );
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body).toEqual(subject);
    }
    const links = (await getLinks()).filter(
      ({ subjectId }) => subjectId === subject.id,
    );
    expect(links).toHaveLength(1);
    expect([first.id, second.id]).toContain(links[0].gradeTypeId);
  }, 10_000);

  it('отклоняет неверную форму массива, пустой PATCH и создание без названия', async () => {
    const [, paired] = types;
    const [subject] = await seedSubjects('Тест: проверка формы');
    const before = await getOwnSubjects();
    const linksBefore = await getLinks();
    for (const additionalGradeTypeIds of [
      null,
      paired.id,
      [null],
      [String(paired.id)],
      [0],
      [1.5],
      [2_147_483_648],
      [paired.id, paired.id],
    ]) {
      await updateSubject(
        subject.id,
        { additionalGradeTypeIds },
        'deputy',
      ).expect(400);
    }
    await createSubject(
      { additionalGradeTypeIds: [paired.id] },
      'deputy',
    ).expect(400);
    await createSubject(
      { name: 'Тест: неверное создание', additionalGradeTypeIds: null },
      'deputy',
    ).expect(400);
    await updateSubject(subject.id, {}, 'deputy').expect(400, {
      statusCode: 400,
      message: 'Укажите название или дополнительные типы работ',
      error: 'Bad Request',
    });
    expect(await getOwnSubjects()).toEqual(before);
    expect(await getLinks()).toEqual(linksBefore);
  });

  it('сохраняет предметы и привязки при общем или неизвестном ID типа', async () => {
    const [common, paired, unlinked] = types;
    const [subject] = await seedSubjects('Тест: исходная привязка');
    await db
      .insert(grade_type_subjects)
      .values({ subject_id: subject.id, grade_type_id: unlinked.id });
    const before = await getOwnSubjects();
    const linksBefore = await getLinks();
    for (const invalidId of [common.id, 2_147_483_647]) {
      const body = {
        name: 'Тест: недопустимое изменение',
        additionalGradeTypeIds: [paired.id, invalidId],
      };
      for (const pending of [
        createSubject(body, 'deputy'),
        updateSubject(subject.id, body, 'deputy'),
      ]) {
        await pending.expect(400, {
          statusCode: 400,
          message: 'Недопустимый дополнительный тип работы',
          error: 'Bad Request',
        });
      }
    }
    await updateSubject(
      2_147_483_647,
      { additionalGradeTypeIds: [common.id] },
      'deputy',
    ).expect(404, {
      statusCode: 404,
      message: 'Предмет не найден',
      error: 'Not Found',
    });
    expect(await getOwnSubjects()).toEqual(before);
    expect(await getLinks()).toEqual(linksBefore);
  });

  it('откатывает создание и изменение предмета при ошибке вставки привязки', async () => {
    const [, previous, replacement] = types;
    const [subject] = await seedSubjects('Тест: предмет до отката');
    await db
      .insert(grade_type_subjects)
      .values({ subject_id: subject.id, grade_type_id: previous.id });
    const before = await getOwnSubjects();
    const linksBefore = await getLinks();
    const constraint = sql.identifier('test_grade_types_subject_rollback');

    await db.execute(sql`
      ALTER TABLE grade_type_subjects
      ADD CONSTRAINT ${constraint} CHECK (false) NOT VALID
    `);
    onTestFinished(async () => {
      await db.execute(sql`
        ALTER TABLE grade_type_subjects DROP CONSTRAINT ${constraint}
      `);
    });

    const body = {
      name: 'Тест: новое название при откате',
      additionalGradeTypeIds: [replacement.id],
    };
    for (const pending of [
      createSubject(body, 'deputy'),
      updateSubject(subject.id, body, 'deputy'),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: 'Неверные данные',
        error: 'Bad Request',
      });
      expect(await getOwnSubjects()).toEqual(before);
      expect(await getLinks()).toEqual(linksBefore);
    }
  });

  it('требует роль завуча или директора при явном массиве, даже пустом', async () => {
    const [, , unlinked] = types;
    const [subject] = await seedSubjects('Тест: предмет для проверки доступа');
    await db
      .insert(grade_type_subjects)
      .values({ subject_id: subject.id, grade_type_id: unlinked.id });
    const before = await getOwnSubjects();
    const linksBefore = await getLinks();
    const body = {
      name: 'Тест: недоступное название',
      additionalGradeTypeIds: [],
    };
    for (const pending of [
      createSubject(body, 'admin'),
      updateSubject(subject.id, body, 'admin'),
    ]) {
      await pending.expect(403, {
        statusCode: 403,
        message: 'Менять типы работ предмета могут только завуч и директор',
        error: 'Forbidden',
      });
    }
    expect(await getOwnSubjects()).toEqual(before);
    expect(await getLinks()).toEqual(linksBefore);

    await db
      .insert(users_roles)
      .values({ user_id: users.deputy.id, role: 'admin' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, users.deputy.id),
            eq(users_roles.role, 'admin'),
          ),
        );
    });
    await updateSubject(
      subject.id,
      { additionalGradeTypeIds: [] },
      'deputy',
    ).expect(200, subject);
    await getGradeTypes('teacher', {
      subjectId: subject.id,
      additionalOnly: 'true',
    }).expect(200, []);
  });
});
