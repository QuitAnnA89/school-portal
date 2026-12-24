import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  class_students,
  classes,
  type NewUser,
  parent_students,
  type Role,
  student_withdrawals,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  type TestUsers,
} from './utils/index.js';

const path = '/student-archive';

type ArchiveUser = Omit<NewUser, 'password_hash'> & { roles?: Role[] };

describe('Архив учеников (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let archive: Awaited<ReturnType<typeof seedArchive>>;
  const extraUserIds: string[] = [];

  const getArchive = (url = path, role: Role | null = 'deputy') => {
    const pending = request(app.getHttpServer()).get(url);
    return role === null
      ? pending
      : pending.set('Authorization', `Bearer ${actors[role].accessToken}`);
  };

  const addUsers = async (...fixtures: ArchiveUser[]) => {
    const rows = fixtures.map(({ id = randomUUID(), roles, ...user }) => ({
      id,
      roles,
      ...user,
      password_hash: 'hash',
    }));
    await db
      .insert(users)
      .values(rows.map(({ roles: _roles, ...user }) => user));
    const ids = rows.map(({ id }) => id);
    extraUserIds.push(...ids);
    const roles = rows.flatMap(({ id, roles = ['student'] }) =>
      roles.map((role) => ({ user_id: id, role })),
    );
    if (roles.length > 0) {
      await db.insert(users_roles).values(roles);
    }
    return ids;
  };

  const addFinalPeriods = (studentIds: string[], endDate = '2026-08-31') =>
    db.insert(class_students).values(
      studentIds.map((id) => ({
        class_id: archive.oldSeventh.id,
        student_id: id,
        start_date: '2025-09-01',
        end_date: endDate,
      })),
    );

  const expectPage = async (
    query: object,
    entries: [string, 'withdrawn' | 'graduated'][],
    { page = 1, limit = 20, total = entries.length } = {},
  ) => {
    const { body }: { body: unknown } = await getArchive()
      .query(query)
      .expect(200);
    expect(body).toMatchObject({
      items: entries.map(([id, status]) => ({ student: { id }, status })),
      page,
      limit,
      total,
    });
  };

  const seedArchive = () =>
    db.transaction(async (tx) => {
      const [closedYear, currentYear, draftYear] = await tx
        .insert(academic_years)
        .values([
          { start_year: 2025, status: 'closed', max_class_number: 7 },
          { start_year: 2026, status: 'current', max_class_number: 7 },
          { start_year: 2027, status: 'draft', max_class_number: 8 },
        ])
        .returning({ id: academic_years.id });
      const [second, oldSixth, oldSeventh, currentSeventh, draftThird] =
        await tx
          .insert(classes)
          .values([
            { academic_year_id: currentYear.id, class_number: 2 },
            { academic_year_id: closedYear.id, class_number: 6 },
            { academic_year_id: closedYear.id, class_number: 7 },
            { academic_year_id: currentYear.id, class_number: 7 },
            { academic_year_id: draftYear.id, class_number: 3 },
          ])
          .returning({ id: classes.id });
      const [withdrawn, graduated, transferred] = await tx
        .insert(users)
        .values(
          [
            ['Максим', 'withdrawn'],
            ['Михаил', 'graduated'],
            ['Матвей', 'transferred'],
          ].map(([name, label]) => ({
            name,
            last_name: 'Иванов',
            login: `student.archive.${label}`,
            password_hash: 'hash',
          })),
        )
        .returning({
          id: users.id,
          name: users.name,
          lastName: users.last_name,
          middleName: users.middle_name,
          login: users.login,
        });
      const studentIds = [withdrawn.id, graduated.id, transferred.id];
      await tx
        .insert(users_roles)
        .values(
          studentIds.map((id) => ({ user_id: id, role: 'student' as const })),
        );
      const [withdrawnPeriod, graduatedPeriod] = await tx
        .insert(class_students)
        .values([
          {
            student_id: withdrawn.id,
            class_id: second.id,
            start_date: '2026-09-01',
            end_date: '2027-01-15',
          },
          {
            student_id: graduated.id,
            class_id: oldSeventh.id,
            start_date: '2025-09-01',
            end_date: '2026-08-31',
          },
          {
            student_id: transferred.id,
            class_id: oldSixth.id,
            start_date: '2025-09-01',
            end_date: '2026-08-31',
          },
          {
            student_id: transferred.id,
            class_id: currentSeventh.id,
            start_date: '2026-09-01',
          },
        ])
        .returning({ id: class_students.id });
      const [withdrawal] = await tx
        .insert(student_withdrawals)
        .values({
          class_student_id: withdrawnPeriod.id,
          withdrawal_date: '2027-01-16',
          created_by: actors.deputy.id,
        })
        .returning({ id: student_withdrawals.id });
      await tx.insert(parent_students).values({
        student_id: withdrawn.id,
        parent_id: actors.parent.id,
      });
      return {
        closedYear,
        currentYear,
        draftYear,
        second,
        oldSeventh,
        draftThird,
        withdrawn,
        graduated,
        studentIds,
        withdrawnPeriod,
        graduatedPeriod,
        withdrawal,
      };
    });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, 'student-archive');
    archive = await seedArchive();
  });

  afterAll(async () => {
    try {
      if (archive) {
        const { closedYear, currentYear, draftYear } = archive;
        const studentIds = [...archive.studentIds, ...extraUserIds];
        const yearIds = [closedYear.id, currentYear.id, draftYear.id];
        const periodIds = db
          .select({ id: class_students.id })
          .from(class_students)
          .where(inArray(class_students.student_id, studentIds));
        await db
          .delete(student_withdrawals)
          .where(inArray(student_withdrawals.class_student_id, periodIds));
        await db
          .delete(parent_students)
          .where(inArray(parent_students.student_id, studentIds));
        await db
          .delete(class_students)
          .where(inArray(class_students.student_id, studentIds));
        await db
          .delete(classes)
          .where(inArray(classes.academic_year_id, yearIds));
        await db
          .delete(academic_years)
          .where(inArray(academic_years.id, yearIds));
        await deleteUsersByIds(db, studentIds);
      }
      if (actors) {
        await deleteTestUsers(db, actors);
      }
    } finally {
      await app?.close();
    }
  });

  it('находит выбывшего и выпускника, показывает карточку выбывшего и пустую страницу поиска', async () => {
    const http = request(app.getHttpServer());
    const authorization = `Bearer ${actors.deputy.accessToken}`;
    const lastPeriod = {
      id: archive.withdrawnPeriod.id,
      academicYearId: archive.currentYear.id,
      startYear: 2026,
      yearStatus: 'current',
      classId: archive.second.id,
      classNumber: 2,
      startDate: '2026-09-01',
      endDate: '2027-01-15',
      withdrawalId: archive.withdrawal.id,
      withdrawalDate: '2027-01-16',
      newEnrollmentId: null,
    };

    await http
      .get('/student-archive')
      .set('Authorization', authorization)
      .query({ search: 'Иванов' })
      .expect(200, {
        items: [
          { student: archive.withdrawn, status: 'withdrawn', lastPeriod },
          {
            student: archive.graduated,
            status: 'graduated',
            lastPeriod: {
              id: archive.graduatedPeriod.id,
              academicYearId: archive.closedYear.id,
              startYear: 2025,
              yearStatus: 'closed',
              classId: archive.oldSeventh.id,
              classNumber: 7,
              startDate: '2025-09-01',
              endDate: '2026-08-31',
              withdrawalId: null,
              withdrawalDate: null,
              newEnrollmentId: null,
            },
          },
        ],
        total: 2,
        page: 1,
        limit: 20,
      });

    await http
      .get(`/student-archive/${archive.withdrawn.id}`)
      .set('Authorization', authorization)
      .expect(200, {
        student: archive.withdrawn,
        status: 'withdrawn',
        parents: [
          {
            id: actors.parent.id,
            name: 'Мария',
            lastName: 'Петрова',
            middleName: 'Ивановна',
          },
        ],
        periods: [lastPeriod],
      });

    await http
      .get('/student-archive')
      .set('Authorization', authorization)
      .query({ search: 'нетсовпадений' })
      .expect(200, { items: [], total: 0, page: 1, limit: 20 });
  });

  it('требует входа на обоих маршрутах', async () => {
    for (const url of [path, `${path}/${archive.withdrawn.id}`]) {
      await getArchive(url, null).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
  });

  it.each(['admin', 'teacher', 'parent', 'student'] as const)(
    'запрещает оба маршрута для роли %s',
    async (role) => {
      for (const url of [path, `${path}/${archive.withdrawn.id}`]) {
        await getArchive(url, role).expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
    },
  );

  it('разрешает оба маршрута директору и администратору с ролью завуча', async () => {
    await db
      .insert(users_roles)
      .values({ user_id: actors.admin.id, role: 'deputy' });
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, actors.admin.id),
            eq(users_roles.role, 'deputy'),
          ),
        );
    });

    for (const role of ['director', 'admin'] as const) {
      await getArchive(path, role).expect(200);
      await getArchive(`${path}/${archive.withdrawn.id}`, role).expect(200);
    }
  });

  it.each([
    ['фильтр role', { role: 'student' }, 'property role should not exist'],
    [
      'повтор поиска',
      { search: ['Иванов', 'Петров'] },
      'search must be a string',
    ],
    ['повтор страницы', { page: [1, 2] }, 'page must be an integer number'],
    [
      'повтор статуса',
      { status: ['withdrawn', 'graduated'] },
      'status must be one of the following values: withdrawn, graduated',
    ],
    [
      'неизвестный статус',
      { status: 'active' },
      'status must be one of the following values: withdrawn, graduated',
    ],
    [
      'нулевой символ',
      { search: 'Ива\u0000нов' },
      'search содержит недопустимый символ',
    ],
    ['нулевую страницу', { page: 0 }, 'page must not be less than 1'],
    [
      'слишком большой размер страницы',
      { limit: 101 },
      'limit must not be greater than 100',
    ],
  ] as const)(
    'отклоняет %s в запросе списка',
    async (_label, query, message) => {
      const { body }: { body: unknown } = await getArchive()
        .query(query)
        .expect(400);
      expect(body).toEqual({
        statusCode: 400,
        message: expect.arrayContaining([message]),
        error: 'Bad Request',
      });
    },
  );

  it('отклоняет неверный UUID карточки', async () => {
    await getArchive(`${path}/not-a-uuid`).expect(400, {
      statusCode: 400,
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
    });
  });

  it('учитывает 31 августа и предел запущенного года при расширении до восьмого класса', async () => {
    const [early, transferred] = await addUsers(
      {
        name: 'Лев',
        last_name: 'Граничный',
        login: 'student.archive.expansion.early',
      },
      {
        name: 'Марк',
        last_name: 'Граничный',
        login: 'student.archive.expansion.transfer',
      },
    );
    await addFinalPeriods([early], '2026-08-30');
    await addFinalPeriods([transferred]);

    const { body }: { body: unknown } = await getArchive(
      `${path}/${early}`,
    ).expect(200);
    expect(body).toMatchObject({
      status: null,
      periods: [{ endDate: '2026-08-30' }],
    });
    await expectPage({ search: 'student.archive.expansion' }, [
      [transferred, 'graduated'],
    ]);

    await db
      .update(academic_years)
      .set({ max_class_number: 8 })
      .where(eq(academic_years.id, archive.currentYear.id));
    onTestFinished(async () => {
      await db
        .update(academic_years)
        .set({ max_class_number: 7 })
        .where(eq(academic_years.id, archive.currentYear.id));
    });
    const expandedCard = await getArchive(`${path}/${transferred}`).expect(200);
    const expandedBody: unknown = expandedCard.body;
    expect(expandedBody).toMatchObject({ status: null });

    const [eighth] = await db
      .insert(classes)
      .values({
        academic_year_id: archive.currentYear.id,
        class_number: 8,
      })
      .returning({ id: classes.id });
    await db.insert(class_students).values({
      student_id: transferred,
      class_id: eighth.id,
      start_date: '2026-09-01',
      end_date: '2027-08-31',
    });
    const transferredCard = await getArchive(`${path}/${transferred}`).expect(
      200,
    );
    const transferredBody: unknown = transferredCard.body;
    expect(transferredBody).toMatchObject({
      status: null,
      periods: [
        { classNumber: 8, yearStatus: 'current' },
        { classNumber: 7, yearStatus: 'closed' },
      ],
    });
    await expectPage({ search: 'student.archive.expansion' }, []);
  });

  it('ранжирует совпадения ФИО, фильтрует архив и сохраняет total за последней страницей', async () => {
    const exactName = { name: 'Пётр', last_name: 'Ёлкин' };
    const [high, partial, low] = await addUsers(
      {
        ...exactName,
        id: '00000000-0000-4000-8000-000000000022',
        login: 'student.archive.ranking.high',
      },
      {
        name: 'Пётр',
        last_name: 'Андреев',
        middle_name: 'Ёлкинович',
        login: 'student.archive.ranking.partial',
      },
      {
        ...exactName,
        id: '00000000-0000-4000-8000-000000000021',
        login: 'student.archive.ranking.low',
      },
    );
    await addFinalPeriods([high, partial, low]);

    const search = 'Петр Елкин';
    for (const [page, ids] of [
      [1, [low, high]],
      [2, [partial]],
      [3, []],
    ] as const) {
      await expectPage(
        { search, status: 'graduated', page, limit: 2 },
        ids.map((id) => [id, 'graduated']),
        { page, limit: 2, total: 3 },
      );
    }
    await expectPage({ search, status: 'withdrawn' }, []);
    await expectPage({ search: 'Макс Иван', status: 'withdrawn' }, [
      [archive.withdrawn.id, 'withdrawn'],
    ]);
    await expectPage({ search: 'T.ARCHIVE.RANKING.H' }, [[high, 'graduated']]);
    await expectPage({ search: 'archive.ranking.%' }, []);
  });

  it('сохраняет историю после возврата, игнорирует отмены и исключает снятую связь', async () => {
    const login = 'student.archive.history';
    const [student, retainedParent, deletedParent] = await addUsers(
      { name: 'Илья', last_name: 'Вернувшийся', login },
      {
        name: 'Анна',
        last_name: 'Белова',
        email: 'archive-retained@school.test',
        roles: ['parent', 'teacher'],
      },
      {
        name: 'Алла',
        last_name: 'Авдеева',
        email: 'archive-deleted@school.test',
        roles: ['parent'],
        deleted_at: new Date(),
      },
    );
    await db.insert(parent_students).values(
      [retainedParent, actors.parent.id, deletedParent, actors.admin.id].map(
        (id) => ({
          parent_id: id,
          student_id: student,
        }),
      ),
    );
    const [previous] = await db
      .insert(class_students)
      .values({
        student_id: student,
        class_id: archive.second.id,
        start_date: '2026-09-01',
        end_date: '2027-01-15',
      })
      .returning({ id: class_students.id });
    const editor = actors.deputy.id;
    await db.insert(student_withdrawals).values(
      ['2026-10-10', '2026-12-10'].map((date) => ({
        class_student_id: previous.id,
        withdrawal_date: date,
        created_by: editor,
        created_at: new Date(`${date}T08:00:00Z`),
        resolved_by: editor,
        resolved_at: new Date(`${date}T09:00:00Z`),
      })),
    );
    const [withdrawal] = await db
      .insert(student_withdrawals)
      .values({
        class_student_id: previous.id,
        withdrawal_date: '2027-01-16',
        created_by: editor,
        created_at: new Date('2027-01-16T08:00:00Z'),
      })
      .returning({ id: student_withdrawals.id });

    const url = `${path}/${student}`;
    const before = await getArchive(url).expect(200);
    const beforeBody: unknown = before.body;
    expect(beforeBody).toMatchObject({
      status: 'withdrawn',
      parents: [{ id: retainedParent }, { id: actors.parent.id }],
      periods: [{ id: previous.id, withdrawalId: withdrawal.id }],
    });
    await expectPage({ search: login }, [[student, 'withdrawn']]);

    const [returned, draft] = await db.transaction(async (tx) => {
      const periods = await tx
        .insert(class_students)
        .values([
          {
            student_id: student,
            class_id: archive.second.id,
            start_date: '2027-02-10',
          },
          {
            student_id: student,
            class_id: archive.draftThird.id,
            start_date: '2027-09-01',
          },
        ])
        .returning({ id: class_students.id });
      await tx
        .update(student_withdrawals)
        .set({
          resolved_by: editor,
          resolved_at: new Date('2027-02-10T09:00:00Z'),
          new_class_student_id: periods[0].id,
        })
        .where(eq(student_withdrawals.id, withdrawal.id));
      await tx.insert(student_withdrawals).values({
        class_student_id: periods[0].id,
        withdrawal_date: '2027-03-16',
        created_by: editor,
        created_at: new Date('2027-03-16T08:00:00Z'),
        resolved_by: editor,
        resolved_at: new Date('2027-03-16T09:00:00Z'),
      });
      await tx
        .delete(parent_students)
        .where(
          and(
            eq(parent_students.student_id, student),
            eq(parent_students.parent_id, actors.parent.id),
          ),
        );
      return periods;
    });

    const after = await getArchive(url).expect(200);
    const afterBody: unknown = after.body;
    expect(afterBody).toMatchObject({
      status: null,
      parents: [{ id: retainedParent }],
      periods: [
        { id: draft.id, yearStatus: 'draft', startDate: '2027-09-01' },
        {
          id: returned.id,
          yearStatus: 'current',
          startDate: '2027-02-10',
          endDate: null,
          withdrawalId: null,
          withdrawalDate: null,
          newEnrollmentId: null,
        },
        {
          id: previous.id,
          endDate: '2027-01-15',
          withdrawalId: null,
          withdrawalDate: '2027-01-16',
          newEnrollmentId: returned.id,
        },
      ],
    });
    await expectPage({ search: login }, []);
  });

  it('читает ученика без периодов и исключает неподходящие аккаунты из карточки и списка', async () => {
    const names = { name: 'Борис', last_name: 'Неподходящий' };
    const ineligible = await addUsers(
      {
        ...names,
        login: 'student.archive.ineligible.deleted',
        deleted_at: new Date(),
      },
      {
        ...names,
        login: 'student.archive.ineligible.mixed',
        roles: ['student', 'teacher'],
      },
      { ...names, login: 'student.archive.ineligible.roleless', roles: [] },
      { ...names, email: 'archive-ineligible@school.test' },
    );
    await addFinalPeriods(ineligible);
    await expectPage({ search: 'Неподходящий' }, []);
    for (const id of [...ineligible, actors.teacher.id, randomUUID()]) {
      await getArchive(`${path}/${id}`).expect(404, {
        statusCode: 404,
        message: 'Ученик не найден',
        error: 'Not Found',
      });
    }

    const { body }: { body: unknown } = await getArchive(
      `${path}/${actors.student.id}`,
    ).expect(200);
    expect(body).toMatchObject({
      student: { id: actors.student.id },
      status: null,
      parents: [],
      periods: [],
    });
  });
});
