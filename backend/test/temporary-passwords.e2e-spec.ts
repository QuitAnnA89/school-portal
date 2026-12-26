import { hashPassword } from '@/common/security/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  account_blocks,
  class_students,
  classes,
  parent_students,
  password_changes,
  type Role,
  sessions,
  student_withdrawals,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { assert, onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteUsersByIds,
  getPassword,
  getPasswordHistory,
  getPasswordState,
  getSignIns,
  lockUsers,
  login,
  rejectTableWrites,
  revokedSignIns,
  runInLockQueue,
  type TestUsers,
} from './utils/index.js';

const prefix = 'temporary-passwords';
const currentPassword = 'school-password';
const generatePath = '/auth/generate-temporary-password';
const issuePath = '/auth/issue-temporary-password';

function readTemporaryPassword(response: Response) {
  expect(response.get('Cache-Control')).toBe('no-store');
  expect(response.get('Set-Cookie')).toBeUndefined();
  const body: unknown = response.body;
  expect(body).toEqual({
    temporaryPassword: expect.stringMatching(
      /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{8}$/,
    ),
  });
  assert(
    typeof body === 'object' &&
      body !== null &&
      'temporaryPassword' in body &&
      typeof body.temporaryPassword === 'string',
  );
  return body.temporaryPassword;
}

describe('Временные пароли (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  const createdUserIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (path: string, accessToken?: string) => {
    const pending = http().post(path);
    return accessToken
      ? pending.set('Authorization', `Bearer ${accessToken}`)
      : pending;
  };
  const issue = (userId: string, accessToken = actors.deputy.accessToken) =>
    post(issuePath, accessToken).send({ userId });
  const getStates = (...ids: string[]) =>
    Promise.all(ids.map((id) => getPasswordState(db, id)));

  const seedFutureDeputy = (userId: string) => {
    const today = sql`(now() AT TIME ZONE 'Europe/Moscow')::date`;
    return db.insert(users_roles).values({
      user_id: userId,
      role: 'deputy',
      start_date: sql`${today} + 1`,
      end_date: sql`${today} + 2`,
    });
  };

  const seedUser = async (label: string, roles: Role[] = ['student']) => {
    const isStudent = roles.includes('student');
    const identifier = isStudent
      ? `temporary.passwords.${label}`
      : `${prefix}-${label}@school.test`;
    const [user] = await db
      .insert(users)
      .values({
        ...(isStudent ? { login: identifier } : { email: identifier }),
        name: 'Максим',
        last_name: 'Сидоров',
        password_hash: passwordHash,
      })
      .returning({ id: users.id });
    createdUserIds.push(user.id);
    if (roles.length > 0) {
      await db
        .insert(users_roles)
        .values(roles.map((role) => ({ user_id: user.id, role })));
    }
    return { id: user.id, identifier };
  };

  const linkChild = (studentId: string, parentId = actors.parent.id) =>
    db
      .insert(parent_students)
      .values({ parent_id: parentId, student_id: studentId });

  const blockLogin = (userId: string) =>
    db
      .insert(account_blocks)
      .values({ user_id: userId, blocked_by: actors.admin.id });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(currentPassword);
  });

  afterAll(async () => {
    try {
      const ids = [
        ...createdUserIds,
        ...Object.values(actors).map(({ id }) => id),
      ];
      await db
        .delete(password_changes)
        .where(
          or(
            inArray(password_changes.user_id, ids),
            inArray(password_changes.changed_by, ids),
          ),
        );
      await db
        .delete(parent_students)
        .where(inArray(parent_students.student_id, ids));
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, ids));
      await deleteUsersByIds(db, ids);
    } finally {
      await app.close();
    }
  });

  it('выдаёт ученику временный пароль повторно и завершает только сеансы ученика', async () => {
    const { id, identifier } = await seedUser('recipient');
    await login(app, identifier, currentPassword);
    await login(app, identifier, currentPassword);
    const issuerIds = [actors.deputy.id, actors.director.id];
    const issuerSignIns = await getSignIns(db, ...issuerIds);
    const originalSignIns = await getSignIns(db, id);
    const temporaryPassword = readTemporaryPassword(
      await issue(id).expect(200),
    );
    expect(await getSignIns(db, id)).toEqual(revokedSignIns(originalSignIns));
    expect(await getPassword(db, id)).toEqual([
      { hash: expect.stringMatching(/^\$argon2/), isTemporary: true },
    ]);
    await login(app, identifier, temporaryPassword);

    const targetSignIns = await getSignIns(db, id);
    expect(targetSignIns).toHaveLength(3);

    const replacement = readTemporaryPassword(
      await issue(id, actors.director.accessToken).expect(200),
    );
    expect(await getSignIns(db, id)).toEqual(revokedSignIns(targetSignIns));
    expect(await getSignIns(db, ...issuerIds)).toEqual(issuerSignIns);
    expect(await getPasswordHistory(db, id)).toEqual(
      issuerIds.map((changedBy) => ({
        id: expect.any(String),
        user_id: id,
        changed_by: changedBy,
        changed_at: expect.any(Date),
      })),
    );
    const denied = await http()
      .post('/auth/login')
      .send({ identifier, password: temporaryPassword })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    await login(app, identifier, replacement);
  });

  it('генерирует пароль для сотрудников и сохраняет состояние базы', async () => {
    const issuerIds = [actors.deputy.id, actors.director.id, actors.admin.id];
    const before = await getStates(...issuerIds);
    const userCount = await db.$count(users);
    const historyCount = await db.$count(password_changes);

    for (const role of ['deputy', 'director', 'admin'] as const) {
      readTemporaryPassword(
        await post(generatePath, actors[role].accessToken).expect(200),
      );
    }
    for (const body of [{ userId: actors.student.id }, []]) {
      const denied = await post(generatePath, actors.admin.accessToken)
        .send(body)
        .expect(400, {
          statusCode: 400,
          message: 'Тело запроса должно быть пустым',
          error: 'Bad Request',
        });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getStates(...issuerIds)).toEqual(before);
    expect(await db.$count(users)).toBe(userCount);
    expect(await db.$count(password_changes)).toBe(historyCount);
  });

  it('требует входа и подходящей роли для обоих маршрутов', async () => {
    const target = await seedUser('guard');
    const before = await getPasswordState(db, target.id);
    for (const pending of [
      post(generatePath),
      post(issuePath).send({ userId: target.id }),
    ]) {
      const denied = await pending.expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    for (const pending of [
      post(generatePath, actors.parent.accessToken),
      post(generatePath, actors.teacher.accessToken),
      issue(target.id, actors.teacher.accessToken),
      issue(target.id, actors.student.accessToken),
    ]) {
      const denied = await pending.expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getPasswordState(db, target.id)).toEqual(before);
  });

  it('принимает только UUID получателя и запрещает выдачу себе даже в верхнем регистре', async () => {
    const ids = [actors.deputy.id, actors.parent.id, actors.student.id];
    const before = await getStates(...ids);
    for (const body of [{}, { userId: 123 }, { userId: 'not-a-uuid' }]) {
      const denied = await post(issuePath, actors.deputy.accessToken)
        .send(body)
        .expect(400, {
          statusCode: 400,
          message: ['userId must be a UUID'],
          error: 'Bad Request',
        });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    const extra = await post(issuePath, actors.deputy.accessToken)
      .send({ userId: actors.student.id, temporaryPassword: 'injected' })
      .expect(400, {
        statusCode: 400,
        message: ['property temporaryPassword should not exist'],
        error: 'Bad Request',
      });
    expect(extra.get('Set-Cookie')).toBeUndefined();
    for (const role of ['deputy', 'parent'] as const) {
      const { id, accessToken } = actors[role];
      const denied = await issue(id.toUpperCase(), accessToken).expect(403, {
        statusCode: 403,
        message: 'Недостаточно прав для выдачи временного пароля',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getStates(...ids)).toEqual(before);
  });

  it('ограничивает выдачу по инициатору и не учитывает запрос самому себе', async () => {
    const issuer = await seedUser('limited-issuer', ['deputy']);
    const first = await seedUser('limitedfirst');
    const second = await seedUser('limitedsecond');
    const { accessToken } = await login(
      app,
      issuer.identifier,
      currentPassword,
    );
    const before = await getPasswordState(db, second.id);
    const limits = app.get(RequestLimitsService);
    for (let attempt = 0; attempt < 9; attempt += 1) {
      limits.assertIssueTemporaryPassword(issuer.id);
    }

    await issue(issuer.id, accessToken).expect(403);
    await issue(first.id, accessToken).expect(200);
    const denied = await issue(second.id, accessToken).expect(429, {
      statusCode: 429,
      message: 'Слишком много запросов. Повторите через минуту.',
    });

    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, second.id)).toEqual(before);
  });

  it('учитывает все текущие и будущие роли получателя и максимальные права инициатора', async () => {
    const admin = await seedUser('adminrole', ['teacher', 'admin']);
    const deputy = await seedUser('deputyrole', ['teacher', 'deputy']);
    const future = await seedUser('future', ['teacher']);
    const combined = await seedUser('combined', ['parent', 'deputy', 'admin']);
    const { accessToken } = await login(
      app,
      combined.identifier,
      currentPassword,
    );
    await seedFutureDeputy(future.id);
    const ids = [admin.id, deputy.id, future.id];
    const before = await getStates(...ids);
    for (const pending of [
      issue(admin.id, actors.director.accessToken),
      issue(deputy.id),
      issue(future.id),
    ]) {
      const denied = await pending.expect(403, {
        statusCode: 403,
        message: 'Недостаточно прав для выдачи временного пароля',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getStates(...ids)).toEqual(before);

    readTemporaryPassword(await issue(admin.id, accessToken).expect(200));
    readTemporaryPassword(
      await issue(combined.id, actors.admin.accessToken).expect(200),
    );
    for (const target of [deputy, future]) {
      readTemporaryPassword(
        await issue(target.id, actors.director.accessToken).expect(200),
      );
    }
  });

  it('показывает родителю только своего действующего ребёнка с единственной ролью ученика', async () => {
    const ownChild = await seedUser('own');
    const mixedChild = await seedUser('mixed', ['student', 'teacher']);
    const otherChild = await seedUser('foreign');
    await linkChild(ownChild.id);
    await linkChild(mixedChild.id);
    await blockLogin(otherChild.id);
    const deniedIds = [mixedChild.id, otherChild.id, randomUUID()];
    const before = await getStates(...deniedIds);
    for (const id of deniedIds) {
      const denied = await issue(id, actors.parent.accessToken).expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getStates(...deniedIds)).toEqual(before);

    const password = readTemporaryPassword(
      await issue(ownChild.id, actors.parent.accessToken).expect(200),
    );
    await login(app, ownChild.identifier, password);

    await seedFutureDeputy(actors.parent.id);
    onTestFinished(async () => {
      await db
        .delete(users_roles)
        .where(
          and(
            eq(users_roles.user_id, actors.parent.id),
            eq(users_roles.role, 'deputy'),
          ),
        );
    });
    const denied = await issue(otherChild.id, actors.parent.accessToken).expect(
      404,
      {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      },
    );
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getStates(...deniedIds)).toEqual(before);
  });

  it('скрывает недоступные записи и возвращает конфликт для допустимого получателя с блокировкой', async () => {
    const deleted = await seedUser('deleted');
    const roleless = await seedUser('roleless', []);
    const future = await seedUser('futureonly', []);
    const withdrawn = await seedUser('withdrawn');
    const blocked = await seedUser('blocked');
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    await seedFutureDeputy(future.id);
    await blockLogin(blocked.id);

    const [year] = await db
      .insert(academic_years)
      .values({ start_year: 2026, status: 'current' })
      .returning({ id: academic_years.id });
    onTestFinished(async () => {
      const periods = db
        .select({ id: class_students.id })
        .from(class_students)
        .where(eq(class_students.student_id, withdrawn.id));
      await db
        .delete(student_withdrawals)
        .where(inArray(student_withdrawals.class_student_id, periods));
      await db
        .delete(class_students)
        .where(eq(class_students.student_id, withdrawn.id));
      await db.delete(classes).where(eq(classes.academic_year_id, year.id));
      await db.delete(academic_years).where(eq(academic_years.id, year.id));
    });
    const [schoolClass] = await db
      .insert(classes)
      .values({ academic_year_id: year.id, class_number: 2 })
      .returning({ id: classes.id });
    const [period] = await db
      .insert(class_students)
      .values({
        class_id: schoolClass.id,
        student_id: withdrawn.id,
        start_date: '2026-09-01',
        end_date: '2026-10-01',
      })
      .returning({ id: class_students.id });
    await db.insert(student_withdrawals).values({
      class_student_id: period.id,
      withdrawal_date: '2026-10-02',
      created_by: actors.deputy.id,
    });
    await linkChild(withdrawn.id);

    const missingIds = [
      randomUUID(),
      deleted.id,
      roleless.id,
      future.id,
      withdrawn.id,
    ];
    const ids = [...missingIds, blocked.id];
    const before = await getStates(...ids);
    for (const pending of [
      ...missingIds.map((id) => issue(id, actors.admin.accessToken)),
      issue(withdrawn.id, actors.parent.accessToken),
    ]) {
      const denied = await pending.expect(404, {
        statusCode: 404,
        message: 'Пользователь не найден',
        error: 'Not Found',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    const denied = await issue(blocked.id).expect(409, {
      statusCode: 409,
      message: 'Вход пользователя заблокирован',
      error: 'Conflict',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getStates(...ids)).toEqual(before);
  });

  it('отказывает родителю, если связь с ребёнком удалена во время ожидания выдачи', async () => {
    const child = await seedUser('unlinkrace');
    await linkChild(child.id);
    await login(app, child.identifier, currentPassword);
    const before = await getPasswordState(db, child.id);
    const link = and(
      eq(parent_students.parent_id, actors.parent.id),
      eq(parent_students.student_id, child.id),
    );
    const [unlinked, denied] = await runInLockQueue(
      db,
      (tx) =>
        tx
          .select({ studentId: parent_students.student_id })
          .from(parent_students)
          .where(link)
          .for('update'),
      [
        http()
          .delete(`/users/${actors.parent.id}/children/${child.id}`)
          .set('Authorization', `Bearer ${actors.deputy.accessToken}`)
          .expect(204, ''),
        issue(child.id, actors.parent.accessToken)
          .expect('Content-Type', /json/)
          .expect(404, {
            statusCode: 404,
            message: 'Пользователь не найден',
            error: 'Not Found',
          }),
      ],
    );
    expect(unlinked.get('Set-Cookie')).toBeUndefined();
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await db.$count(parent_students, link)).toBe(0);
    expect(await getPasswordState(db, child.id)).toEqual(before);
  }, 10_000);

  it('после прохождения guard заново проверяет полномочия и сеанс инициатора', async () => {
    const lostRole = await seedUser('lostrole', ['teacher', 'deputy']);
    const lostSession = await seedUser('lostsession', ['deputy']);
    const first = await login(app, lostRole.identifier, currentPassword);
    const second = await login(app, lostSession.identifier, currentPassword);
    const [{ sessionId }] = await getSignIns(db, lostSession.id);
    const target = await seedUser('recheck');
    await login(app, target.identifier, currentPassword);
    const before = await getPasswordState(db, target.id);
    const revokedAt = new Date();
    const [forbidden, unauthorized] = await runInLockQueue(
      db,
      async (tx) => {
        await lockUsers(lostRole.id, lostSession.id)(tx);
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, lostRole.id),
              eq(users_roles.role, 'deputy'),
            ),
          );
        await tx
          .update(sessions)
          .set({ revoked_at: revokedAt })
          .where(eq(sessions.id, sessionId));
      },
      [
        issue(target.id, first.accessToken)
          .expect('Content-Type', /json/)
          .expect(403, {
            statusCode: 403,
            message: 'Недостаточно прав для выдачи временного пароля',
            error: 'Forbidden',
          }),
        issue(target.id, second.accessToken)
          .expect('Content-Type', /json/)
          .expect(401, {
            statusCode: 401,
            message: 'Требуется авторизация',
            error: 'Unauthorized',
          }),
      ],
    );
    expect(forbidden.get('Set-Cookie')).toBeUndefined();
    expect(unauthorized.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, target.id)).toEqual(before);
  }, 10_000);

  it('откатывает временный пароль и отзыв сеансов при отказе записи в историю', async () => {
    const target = await seedUser('rollback');
    await login(app, target.identifier, currentPassword);
    const before = await getPasswordState(db, target.id);
    await rejectTableWrites(
      db,
      password_changes,
      'temporary_passwords_test_reject_insert',
      eq(password_changes.user_id, target.id),
    );

    const denied = await issue(target.id).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getPasswordState(db, target.id)).toEqual(before);
  });
});
