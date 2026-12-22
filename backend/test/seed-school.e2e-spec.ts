import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  grade_type_subjects,
  grade_types,
  subjects,
} from '@/infrastructure/db/schema/index.js';
import { SchoolSeedRepository } from '@/scripts/school/index.js';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  lockTable,
  rejectTableWrites,
  runOperationsWithLock,
  type TestUsers,
} from './utils/index.js';

describe('Первоначальное заполнение школы (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let users: TestUsers;

  const getState = async () => {
    const [subjectRows, typeRows, links] = await Promise.all([
      db.select().from(subjects).orderBy(subjects.id),
      db.select().from(grade_types).orderBy(grade_types.id),
      db
        .select()
        .from(grade_type_subjects)
        .orderBy(
          grade_type_subjects.subject_id,
          grade_type_subjects.grade_type_id,
        ),
    ]);
    return { subjectRows, typeRows, links };
  };
  const getGradeTypes = (subjectId: number) =>
    request(app.getHttpServer())
      .get('/grade-types')
      .query({ subjectId })
      .set('Authorization', `Bearer ${users.teacher.accessToken}`);

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    users = await createTestUsers(app, 'seed-school');
  });

  let ownsCatalog = false;
  beforeEach(async () => {
    expect(await getState()).toEqual({
      subjectRows: [],
      typeRows: [],
      links: [],
    });
    ownsCatalog = true;
  });

  afterEach(async () => {
    if (!ownsCatalog) return;
    await db.delete(grade_type_subjects);
    await db.delete(grade_types);
    await db.delete(subjects);
    ownsCatalog = false;
  });

  afterAll(async () => {
    await deleteTestUsers(db, users);
    await app.close();
  });

  it('при двух первичных запусках загружает один справочник и сохраняет правки при повторном запуске', async () => {
    const repository = new SchoolSeedRepository(db);
    const results = await runOperationsWithLock(db, lockTable(grade_types), [
      () => repository.seed(),
      () => repository.seed(),
    ]);
    expect(results.toSorted()).toEqual(['already-seeded', 'seeded']);
    const { subjectRows, typeRows, links } = await getState();
    expect(subjectRows.map(({ name }) => name).sort()).toEqual([
      'Английский язык',
      'Биология',
      'География',
      'Изобразительное искусство',
      'Информатика',
      'История',
      'Литература',
      'Литературное чтение',
      'Математика',
      'Музыка',
      'Окружающий мир',
      'Русский язык',
      'Технология',
      'Физическая культура',
      'Хореография',
      'Шахматы',
    ]);
    expect(
      typeRows.map(({ name, weight, is_paired, applies_to_all }) => [
        name,
        weight,
        is_paired,
        applies_to_all,
      ]),
    ).toEqual([
      ['Ответ на уроке', 1, false, true],
      ['Контрольная', 2, false, true],
      ['Проверочная', 3, false, true],
      ['Диктант', 2, true, false],
      ['Изложение', 2, true, false],
      ['Сочинение', 2, true, false],
    ]);
    expect(links).toHaveLength(5);

    const russian = subjectRows.find(({ name }) => name === 'Русский язык');
    const literature = subjectRows.find(({ name }) => name === 'Литература');
    const reading = subjectRows.find(
      ({ name }) => name === 'Литературное чтение',
    );
    const math = subjectRows.find(({ name }) => name === 'Математика');
    if (!russian || !literature || !reading || !math) {
      throw new Error(
        'В загруженном справочнике отсутствуют ожидаемые предметы',
      );
    }

    const types = typeRows.map(({ id, name, is_paired }) => ({
      id,
      name,
      isPaired: is_paired,
    }));
    const common = types.slice(0, 3);
    await getGradeTypes(russian.id).expect(200, types);
    await getGradeTypes(literature.id).expect(200, [
      ...common,
      ...types.slice(4),
    ]);
    await getGradeTypes(reading.id).expect(200, common);
    await getGradeTypes(math.id).expect(200, common);

    const renamed = 'Русский язык и речь';
    for (const { id, name } of [
      { id: russian.id, name: renamed },
      literature,
    ]) {
      await request(app.getHttpServer())
        .patch(`/subjects/${id}`)
        .set('Authorization', `Bearer ${users.deputy.accessToken}`)
        .send({ name, additionalGradeTypeIds: [] })
        .expect(200, { id, name });
    }
    const before = await getState();
    expect(before.links).toEqual([]);
    expect(before.subjectRows).toContainEqual(
      expect.objectContaining({ id: russian.id, name: renamed }),
    );
    await expect(repository.seed()).resolves.toBe('already-seeded');
    expect(await getState()).toEqual(before);
    await getGradeTypes(math.id).expect(200, common);
  }, 10_000);

  it('сохраняет предмет «русский язык» и привязывает к нему три типа работ', async () => {
    const [existing] = await db
      .insert(subjects)
      .values({ name: 'русский язык' })
      .returning();

    await expect(new SchoolSeedRepository(db).seed()).resolves.toBe('seeded');

    const { subjectRows, links } = await getState();
    expect(subjectRows).toHaveLength(16);
    expect(subjectRows).toContainEqual(existing);
    expect(links).toHaveLength(5);
    expect(
      links.filter(({ subject_id }) => subject_id === existing.id),
    ).toHaveLength(3);
  });

  it('откатывает вставку предметов и типов работ при сбое вставки привязок', async () => {
    await db.insert(subjects).values({ name: 'Математика' });
    const before = await getState();
    await rejectTableWrites(
      db,
      grade_type_subjects,
      'test_school_seed_rollback',
    );

    await expect(new SchoolSeedRepository(db).seed()).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'test_school_seed_rollback' },
    });
    expect(await getState()).toEqual(before);
  });

  it('отказывается дополнять неполный справочник и сохраняет исходные строки', async () => {
    const [subject] = await db
      .insert(subjects)
      .values({ name: 'Родной язык' })
      .returning({ id: subjects.id });
    const [dictation] = await db
      .insert(grade_types)
      .values({
        name: 'Диктант',
        weight: 2,
        is_paired: true,
        applies_to_all: false,
      })
      .returning({ id: grade_types.id });
    await db
      .insert(grade_type_subjects)
      .values({ grade_type_id: dictation.id, subject_id: subject.id });
    const before = await getState();

    await expect(new SchoolSeedRepository(db).seed()).rejects.toThrow(
      'Существующие типы работ расходятся со справочником школы. Загрузка отменена.',
    );
    expect(await getState()).toEqual(before);
  });
});
