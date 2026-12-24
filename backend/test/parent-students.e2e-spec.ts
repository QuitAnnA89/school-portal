import { hashPassword } from '@/common/security/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type NewUser,
  parent_students,
  type Role,
  sessions,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteTestUsers,
  deleteUsersByIds,
  lockTable,
  login,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const prefix = 'parent-students';
const password = 'password';
const email = (label: string) => `${prefix}-${label}@school.test`;

describe('Связи родителей и учеников (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  const extraUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const auth = (role: Role) => `Bearer ${actors[role].accessToken}`;
  const authorize = (pending: Test, bearer?: string) =>
    bearer ? pending.set('Authorization', bearer) : pending;
  const childrenPath = (parentId: string) => `/users/${parentId}/children`;
  const getMyChildren = (bearer?: string) =>
    authorize(http().get('/users/me/children'), bearer);
  const getChildren = (parentId: string, bearer?: string) =>
    authorize(http().get(childrenPath(parentId)), bearer);
  const getParents = (studentId: string, bearer?: string) =>
    authorize(http().get(`/users/${studentId}/parents`), bearer);
  const post = (parentId: string, body: object, bearer?: string) =>
    authorize(http().post(childrenPath(parentId)).send(body), bearer);
  const unlink = (parentId: string, studentId: string, bearer?: string) =>
    authorize(http().delete(`${childrenPath(parentId)}/${studentId}`), bearer);

  const studentProfile = () => ({
    id: actors.student.id,
    name: 'Максим',
    lastName: 'Сидоров',
    middleName: null,
  });
  const addParentRole = async (role: 'deputy' | 'director' | 'admin') => {
    const { id } = actors[role];
    await http()
      .post(`/users/${id}/roles`)
      .set('Authorization', auth(role))
      .send({ role: 'parent' })
      .expect(201);
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(eq(users_roles.user_id, id), eq(users_roles.role, 'parent')),
        );
    });
  };

  const pair = (parentId: string, studentId: string) => ({
    parent_id: parentId,
    student_id: studentId,
  });
  const getPairs = (parentIds: string[]) =>
    db
      .select()
      .from(parent_students)
      .where(inArray(parent_students.parent_id, parentIds))
      .orderBy(parent_students.parent_id, parent_students.student_id);
  const seedPair = async (parentId: string, studentId: string) => {
    await db.insert(parent_students).values(pair(parentId, studentId));
    onTestFinished(async () => {
      await db
        .delete(parent_students)
        .where(
          and(
            eq(parent_students.parent_id, parentId),
            eq(parent_students.student_id, studentId),
          ),
        );
    });
  };

  const createUser = async (
    label: string,
    roles: Role[],
    fields: Partial<NewUser> = {},
  ) => {
    const [user] = await db
      .insert(users)
      .values({
        email: fields.login ? null : email(label),
        password_hash: passwordHash,
        name: 'Вера',
        last_name: 'Яковлева',
        ...fields,
      })
      .returning({
        id: users.id,
        name: users.name,
        lastName: users.last_name,
        middleName: users.middle_name,
      });
    extraUserIds.push(user.id);
    await db
      .insert(users_roles)
      .values(roles.map((role) => ({ user_id: user.id, role })));
    return user;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
  });

  afterAll(async () => {
    try {
      const ids = [
        ...extraUserIds,
        ...Object.values(actors).map(({ id }) => id),
      ];
      await db
        .delete(parent_students)
        .where(
          or(
            inArray(parent_students.parent_id, ids),
            inArray(parent_students.student_id, ids),
          ),
        );
      await deleteUsersByIds(db, extraUserIds);
      await deleteTestUsers(db, actors);
    } finally {
      await app.close();
    }
  });

  it('привязывает ученика до зачисления и сразу убирает связь из кабинета после отвязки', async () => {
    const parentId = actors.parent.id;
    const studentId = actors.student.id;
    const child = studentProfile();
    const parent = {
      id: parentId,
      name: 'Мария',
      lastName: 'Петрова',
      middleName: 'Ивановна',
      email: `${prefix}-parent@school.test`,
    };
    const participantIds = [parentId, studentId];
    const getParticipantState = () =>
      Promise.all([
        db
          .select()
          .from(users)
          .where(inArray(users.id, participantIds))
          .orderBy(users.id),
        db
          .select()
          .from(users_roles)
          .where(inArray(users_roles.user_id, participantIds))
          .orderBy(users_roles.user_id, users_roles.role),
        db
          .select()
          .from(sessions)
          .where(inArray(sessions.user_id, participantIds))
          .orderBy(sessions.id),
      ]);
    const before = await getParticipantState();

    await getMyChildren(auth('parent')).expect(200, []);
    const linked = await post(parentId, { studentId }, auth('deputy')).expect(
      201,
      { parentId, studentId },
    );
    expect(linked.get('Set-Cookie')).toBeUndefined();
    expect(await getPairs([parentId])).toEqual([
      {
        parent_id: parentId,
        student_id: studentId,
        created_at: expect.any(Date),
      },
    ]);
    expect(await getParticipantState()).toEqual(before);

    await getChildren(parentId, auth('deputy')).expect(200, [child]);
    await getParents(studentId, auth('director')).expect(200, [parent]);
    await getMyChildren(auth('parent')).expect(200, [child]);

    const unlinked = await unlink(parentId, studentId, auth('director')).expect(
      204,
      '',
    );
    expect(unlinked.get('Set-Cookie')).toBeUndefined();
    expect(await getPairs([parentId])).toEqual([]);
    expect(await getParticipantState()).toEqual(before);

    await getChildren(parentId, auth('deputy')).expect(200, []);
    await getParents(studentId, auth('director')).expect(200, []);
    await getMyChildren(auth('parent')).expect(200, []);
    await http()
      .get('/users/me')
      .set('Authorization', auth('student'))
      .expect(200, {
        ...child,
        email: null,
        login: 'parent.students.student',
        roles: ['student'],
      });
  });

  it('требует входа на всех маршрутах и сохраняет существующую пару', async () => {
    const { parent, student } = actors;
    await seedPair(parent.id, student.id);
    const before = await getPairs([parent.id]);
    for (const pending of [
      getMyChildren(),
      getChildren(parent.id),
      getParents(student.id),
      post(parent.id, { studentId: student.id }),
      unlink(parent.id, student.id),
    ]) {
      await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
    }
    expect(await getPairs([parent.id])).toEqual(before);
  });

  it.each(['admin', 'parent', 'student', 'teacher'] as const)(
    'закрывает управление семейными связями для роли %s',
    async (role) => {
      const { parent, student } = actors;
      await seedPair(parent.id, student.id);
      const before = await getPairs([parent.id]);
      for (const pending of [
        getChildren(parent.id, auth(role)),
        getParents(student.id, auth(role)),
        post(parent.id, { studentId: student.id }, auth(role)),
        unlink(parent.id, student.id, auth(role)),
      ]) {
        await pending.expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
      }
      expect(await getPairs([parent.id])).toEqual(before);
    },
  );

  it.each(['admin', 'director', 'deputy', 'teacher', 'student'] as const)(
    'закрывает семейный кабинет для роли %s без роли родителя',
    async (role) => {
      await getMyChildren(auth(role)).expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    },
  );

  it('завуч с ролями администратора и родителя видит своих детей и меняет только выбранную чужую пару', async () => {
    const staff = await createUser('staff-parent', [
      'admin',
      'deputy',
      'parent',
    ]);
    const { id: parentId } = await createUser('other-parent', ['parent']);
    const student = await createUser('linked', ['student'], {
      login: 'parent.students.linked',
    });
    const otherChild = await createUser('other-child', ['student'], {
      last_name: 'Сидоров',
      login: 'parent.students.other',
    });
    const { accessToken } = await login(app, email('staff-parent'), password);
    const bearer = `Bearer ${accessToken}`;

    await getMyChildren(bearer).expect(200, []);
    await seedPair(staff.id, student.id);
    await seedPair(parentId, otherChild.id);
    const parentIds = [parentId, staff.id];
    const before = await getPairs(parentIds);

    await post(parentId, { studentId: student.id }, bearer).expect(201, {
      parentId,
      studentId: student.id,
    });
    const linked = await getPairs(parentIds);
    expect(linked).toEqual(
      expect.arrayContaining([
        ...before,
        { ...pair(parentId, student.id), created_at: expect.any(Date) },
      ]),
    );
    expect(linked).toHaveLength(3);
    await getChildren(parentId, bearer).expect(200, [otherChild, student]);
    await getMyChildren(bearer)
      .query({ parentId, userId: parentId })
      .expect(200, [student]);

    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, student.id));
    await unlink(parentId, student.id, bearer).expect(204, '');
    expect(await getPairs(parentIds)).toEqual(before);
    await getChildren(parentId, bearer).expect(200, [otherChild]);
    await getMyChildren(bearer).expect(200, []);
    await unlink(parentId, student.id, bearer).expect(404, {
      statusCode: 404,
      message: 'Семейная связь не найдена',
      error: 'Not Found',
    });
    expect(await getPairs(parentIds)).toEqual(before);
  });

  it.each(['deputy', 'director'] as const)(
    'разрешает сотруднику с ролью %s привязать к себе ребёнка после получения parent и снять связь',
    async (role) => {
      const parentId = actors[role].id;
      const studentId = actors.student.id;
      const bearer = auth(role);
      await post(parentId, { studentId }, bearer).expect(404, {
        statusCode: 404,
        message: 'Родитель не найден',
        error: 'Not Found',
      });
      expect(await getPairs([parentId])).toEqual([]);

      await addParentRole(role);
      await post(parentId.toUpperCase(), { studentId }, bearer).expect(201, {
        parentId,
        studentId,
      });
      await getMyChildren(bearer).expect(200, [studentProfile()]);
      await unlink(parentId.toUpperCase(), studentId, bearer).expect(204, '');
      await getMyChildren(bearer).expect(200, []);
      expect(await getPairs([parentId])).toEqual([]);
    },
  );

  it('администратор с ролью родителя видит своих детей, но не может менять свои связи', async () => {
    const parentId = actors.admin.id;
    const studentId = actors.student.id;
    const bearer = auth('admin');
    await addParentRole('admin');
    await post(parentId, { studentId }, bearer).expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    expect(await getPairs([parentId])).toEqual([]);
    await seedPair(parentId, studentId);
    await unlink(parentId, studentId, bearer).expect(403, {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    });
    await getMyChildren(bearer).expect(200, [studentProfile()]);
  });

  it('отклоняет неверный UUID в пути каждого маршрута с идентификатором', async () => {
    const { parent, student } = actors;
    const bearer = auth('deputy');
    await seedPair(parent.id, student.id);
    const before = await getPairs([parent.id]);
    for (const pending of [
      getChildren('invalid', bearer),
      getParents('invalid', bearer),
      post('invalid', { studentId: student.id }, bearer),
      unlink('invalid', student.id, bearer),
      unlink(parent.id, 'invalid', bearer),
    ]) {
      await pending.expect(400, {
        statusCode: 400,
        message: 'Validation failed (uuid is expected)',
        error: 'Bad Request',
      });
    }
    expect(await getPairs([parent.id])).toEqual(before);
  });

  it.each([
    ['пропущенный studentId', () => ({}), ['studentId must be a UUID']],
    [
      'null вместо studentId',
      () => ({ studentId: null }),
      ['studentId must be a UUID'],
    ],
    [
      'неверный studentId',
      () => ({ studentId: 'invalid' }),
      ['studentId must be a UUID'],
    ],
    [
      'лишнее поле',
      () => ({ studentId: actors.student.id, extra: true }),
      ['property extra should not exist'],
    ],
  ] as const)('отклоняет %s в теле привязки', async (_label, body, message) => {
    const parentId = actors.parent.id;
    await post(parentId, body(), auth('deputy')).expect(400, {
      statusCode: 400,
      message,
      error: 'Bad Request',
    });
    expect(await getPairs([parentId])).toEqual([]);
  });

  it('отклоняет один UUID с обеих сторон и проверяет отсутствующего родителя раньше ученика', async () => {
    const parentId = actors.parent.id;
    const missingParent = randomUUID();
    const missingStudent = randomUUID();
    const bearer = auth('deputy');
    await post(parentId.toUpperCase(), { studentId: parentId }, bearer).expect(
      400,
      {
        statusCode: 400,
        message: 'Родитель и ученик должны быть разными пользователями',
        error: 'Bad Request',
      },
    );
    await post(missingParent, { studentId: missingStudent }, bearer).expect(
      404,
      {
        statusCode: 404,
        message: 'Родитель не найден',
        error: 'Not Found',
      },
    );
    expect(await getPairs([parentId, missingParent])).toEqual([]);
  });

  it.each(['parent', 'student'] as const)(
    'фильтрует связанные записи %s по активности, ролям и идентификатору и сортирует по ФИО и ID',
    async (role) => {
      const parents = role === 'parent';
      const oppositeRole = parents ? 'student' : 'parent';
      const root = await createUser(
        `${role}-list`,
        [oppositeRole],
        parents ? { login: 'parent.students.list' } : {},
      );
      const identifier = (index: number) =>
        parents ? {} : { login: `parent.students.order.${index}` };
      const [lowerId, higherId] = [randomUUID(), randomUUID()].sort();
      const names = [
        { last_name: 'Ёлкин', name: 'Яна' },
        { last_name: 'Жуков', name: 'Анна', middle_name: 'Андреевна' },
        {
          last_name: 'ЖУКОВ',
          name: 'АННА',
          middle_name: 'БОРИСОВНА',
          id: lowerId,
        },
        {
          last_name: 'Жуков',
          name: 'Анна',
          middle_name: 'Борисовна',
          id: higherId,
        },
        { last_name: 'Жуков', name: 'Анна' },
        { last_name: 'Жуков', name: 'Борис' },
      ];
      const allowed = await Promise.all(
        names.map(async (fields, index) => {
          const label = `${role}-order-${index}`;
          const profile = await createUser(label, [role], {
            ...identifier(index),
            ...fields,
          });
          return parents ? { ...profile, email: email(label) } : profile;
        }),
      );
      const rejected = await Promise.all([
        createUser(`${role}-deleted`, [role], {
          ...identifier(10),
          deleted_at: new Date(),
        }),
        createUser(`${role}-teacher-only`, ['teacher'], identifier(11)),
        createUser(
          `${role}-mixed`,
          [role, parents ? 'student' : 'teacher'],
          identifier(12),
        ),
        createUser(
          `${role}-wrong-identifier`,
          [role],
          parents ? { login: 'parent.students.wrong.parent' } : {},
        ),
      ]);
      await db
        .insert(parent_students)
        .values(
          [...rejected, ...allowed]
            .reverse()
            .map(({ id }) => (parents ? pair(id, root.id) : pair(root.id, id))),
        );
      const bearer = auth('deputy');
      await (
        parents ? getParents(root.id, bearer) : getChildren(root.id, bearer)
      ).expect(200, allowed);

      const parentIds = [
        root.id,
        actors.parent.id,
        ...rejected.map(({ id }) => id),
      ];
      const before = await getPairs(parentIds);
      for (const id of [...rejected.map((user) => user.id), randomUUID()]) {
        const reads = parents
          ? getChildren(id, bearer)
          : getParents(id, bearer);
        const writes = parents
          ? post(id, { studentId: actors.student.id }, bearer)
          : post(actors.parent.id, { studentId: id }, bearer);
        for (const pending of [reads, writes]) {
          await pending.expect(404, {
            statusCode: 404,
            message: parents ? 'Родитель не найден' : 'Ученик не найден',
            error: 'Not Found',
          });
        }
      }
      expect(await getPairs(parentIds)).toEqual(before);
    },
  );

  it('применяет CHECK, составной ключ и оба внешних ключа без каскада при прямой записи', async () => {
    const parent = await createUser('constraints-parent', ['parent']);
    const student = await createUser('constraints-student', ['student'], {
      login: 'parent.students.constraints',
    });
    const row = pair(parent.id, student.id);
    await seedPair(parent.id, student.id);
    const before = await getPairs([parent.id]);

    await expect(
      db.insert(parent_students).values(pair(parent.id, parent.id)),
    ).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'parent_students_distinct_users' },
    });
    await expect(db.insert(parent_students).values(row)).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: 'parent_students_parent_id_student_id_pk',
      },
    });
    for (const [invalid, constraint] of [
      [pair(randomUUID(), student.id), 'parent_students_parent_id_users_id_fk'],
      [pair(parent.id, randomUUID()), 'parent_students_student_id_users_id_fk'],
    ] as const) {
      await expect(
        db.insert(parent_students).values(invalid),
      ).rejects.toMatchObject({
        cause: { code: '23503', constraint },
      });
    }
    for (const [id, constraint] of [
      [parent.id, 'parent_students_parent_id_users_id_fk'],
      [student.id, 'parent_students_student_id_users_id_fk'],
    ] as const) {
      await expect(
        db.transaction(async (tx) => {
          await tx.delete(sessions).where(eq(sessions.user_id, id));
          await tx.delete(users_roles).where(eq(users_roles.user_id, id));
          await tx.delete(users).where(eq(users.id, id));
        }),
      ).rejects.toMatchObject({ cause: { code: '23503', constraint } });
    }
    expect(await getPairs([parent.id])).toEqual(before);
  });

  it('при одновременной привязке одной пары возвращает 201 и 409 и сохраняет одну строку', async () => {
    const parent = await createUser('duplicate', ['parent']);
    const student = await createUser('duplicate-student', ['student'], {
      login: 'parent.students.duplicate',
    });
    const parentId = parent.id;
    const studentId = student.id;
    const responses = await runWithLock(db, lockTable(parent_students), [
      post(parentId, { studentId }, auth('deputy')),
      post(parentId, { studentId }, auth('director')),
    ]);
    const [linked, conflict] = responses.sort((a, b) => a.status - b.status);
    expect([linked.status, conflict.status]).toEqual([201, 409]);
    const linkedBody: unknown = linked.body;
    const conflictBody: unknown = conflict.body;
    expect(linkedBody).toEqual({ parentId, studentId });
    expect(conflictBody).toEqual({
      statusCode: 409,
      message: 'Ребёнок уже привязан к родителю',
      error: 'Conflict',
    });
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getPairs([parentId])).toEqual([
      { ...pair(parentId, studentId), created_at: expect.any(Date) },
    ]);
  }, 10_000);

  it('отказывает во всех ожидающих записях, когда сотрудник теряет роль завуча', async () => {
    const staff = await createUser('revoked', ['admin', 'deputy']);
    const parent = await createUser('revoked-target', ['parent']);
    const newChild = await createUser('revoked-child', ['student'], {
      login: 'parent.students.revoked',
    });
    const existingChildId = actors.student.id;
    const { accessToken } = await login(app, email('revoked'), password);
    const bearer = `Bearer ${accessToken}`;
    await seedPair(parent.id, existingChildId);
    const before = await getPairs([parent.id]);

    const responses = await runWithLock(
      db,
      async (tx) => {
        // Guard видит роль до коммита, а запись ждёт блокировку сотрудника.
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, staff.id))
          .for('update');
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, staff.id),
              eq(users_roles.role, 'deputy'),
            ),
          );
      },
      [
        post(parent.id, { studentId: newChild.id }, bearer),
        unlink(parent.id, existingChildId, bearer),
      ],
    );
    for (const denied of responses) {
      expect(denied.status).toBe(403);
      const body: unknown = denied.body;
      expect(body).toEqual({
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getPairs([parent.id])).toEqual(before);
  }, 10_000);
});
