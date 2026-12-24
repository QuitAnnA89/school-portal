import { hashPassword } from '@/common/security/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  type AcademicYear,
  account_blocks,
  academic_years,
  admin_changes,
  class_subjects,
  classes,
  parent_students,
  refresh_tokens,
  type Role,
  sessions,
  staff_dismissals,
  staff_rehires,
  subjects,
  type Subject,
  teacher_working_days,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import {
  createTestApp,
  createTestUsers,
  deleteUsersByIds,
  lockAcademicYear,
  login,
  readPreviewToken,
  rejectTableWrites,
  runInLockQueue,
  runWithLock,
  type TestUsers,
} from './utils/index.js';

const path = '/staff-dismissals';
const prefix = 'staff-dismissals';
const password = 'password';
const noAssignments = { homerooms: [], classSubjects: [] };

describe('Увольнение сотрудников (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let actors: TestUsers;
  let passwordHash: string;
  let draft: AcademicYear;
  let current: AcademicYear;
  let closed: AcademicYear;
  let math: Subject;
  const employeeIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (
    url: string,
    body: object,
    token = actors.director.accessToken,
  ) => http().post(url).auth(token, { type: 'bearer' }).send(body);
  const preview = (userId: string, token?: string) =>
    post(`${path}/preview`, { userId }, token);
  const confirm = (body: object, token?: string) => post(path, body, token);
  const profile = (token: string) =>
    http().get('/users/me').auth(token, { type: 'bearer' });
  const getHistory = (userId: string) =>
    db
      .select()
      .from(staff_dismissals)
      .where(eq(staff_dismissals.user_id, userId));

  const getRoles = (userId: string) =>
    db
      .select()
      .from(users_roles)
      .where(eq(users_roles.user_id, userId))
      .orderBy(users_roles.role);
  const getDays = (userId: string) =>
    db
      .select()
      .from(teacher_working_days)
      .where(eq(teacher_working_days.teacher_id, userId))
      .orderBy(teacher_working_days.weekday);
  const getSignIns = (userId: string) =>
    db
      .select({
        sessionId: sessions.id,
        sessionRevokedAt: sessions.revoked_at,
        refreshId: refresh_tokens.id,
        refreshRevokedAt: refresh_tokens.revoked_at,
      })
      .from(sessions)
      .leftJoin(refresh_tokens, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(sessions.user_id, userId))
      .orderBy(sessions.id, refresh_tokens.id);
  const tokenFor = async (userId: string) =>
    readPreviewToken((await preview(userId).expect(200)).body);

  const seedAdult = async (label: string, roles: Role[]) => {
    const email = `${prefix}-${label}@school.test`;
    const profile = {
      email,
      name: 'Ирина',
      lastName: 'Белова',
      middleName: null,
    };
    const { id } = await app.get(UsersRepository).createWithRoles(
      {
        email,
        name: profile.name,
        last_name: profile.lastName,
        password_hash: passwordHash,
      },
      roles,
    );
    employeeIds.push(id);
    return { id, ...profile };
  };
  const seedRooms = (year: AcademicYear, teachers: (string | null)[]) =>
    db
      .insert(classes)
      .values(
        teachers.map((teacherId, index) => ({
          academic_year_id: year.id,
          class_number: index + 2,
          homeroom_teacher_id: teacherId,
        })),
      )
      .returning();
  const assignMath = async (classId: string, teacherId: string) => {
    const [row] = await db
      .insert(class_subjects)
      .values({
        class_id: classId,
        subject_id: math.id,
        teacher_id: teacherId,
        lessons_per_week: 5,
      })
      .returning();
    return row;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    actors = await createTestUsers(app, prefix);
    passwordHash = await hashPassword(password);
    [draft, current, closed] = await db
      .insert(academic_years)
      .values([
        { start_year: 2073, status: 'draft' },
        { start_year: 2072, status: 'current' },
        { start_year: 2071, status: 'closed' },
      ])
      .returning();
    [math] = await db
      .insert(subjects)
      .values({ name: 'Математика для проверки увольнения' })
      .returning();
  });

  afterEach(async () => {
    await db
      .delete(class_subjects)
      .where(eq(class_subjects.subject_id, math.id));
    await db
      .delete(classes)
      .where(
        inArray(classes.academic_year_id, [draft.id, current.id, closed.id]),
      );
  });

  afterAll(async () => {
    try {
      await db.delete(subjects).where(eq(subjects.id, math.id));
      await db
        .delete(academic_years)
        .where(inArray(academic_years.id, [draft.id, current.id, closed.id]));
      await db
        .delete(admin_changes)
        .where(inArray(admin_changes.recipient_id, employeeIds));
      await db
        .delete(account_blocks)
        .where(inArray(account_blocks.user_id, employeeIds));
      await db
        .delete(staff_rehires)
        .where(inArray(staff_rehires.user_id, employeeIds));
      await db
        .delete(staff_dismissals)
        .where(inArray(staff_dismissals.user_id, employeeIds));
      await db
        .delete(parent_students)
        .where(inArray(parent_students.parent_id, employeeIds));
      await deleteUsersByIds(db, [
        ...employeeIds,
        ...Object.values(actors).map(({ id }) => id),
      ]);
    } finally {
      await app.close();
    }
  });

  it('увольняет учителя-родителя с передачей математики и освобождением классного руководства', async () => {
    const teacher = await seedAdult('teacher-parent', ['teacher', 'parent']);
    const { id: userId, email } = teacher;
    const child = {
      id: actors.student.id,
      name: 'Максим',
      lastName: 'Сидоров',
      middleName: null,
    };
    await db
      .insert(parent_students)
      .values({ parent_id: userId, student_id: child.id });
    const oldSignIns = [
      await login(app, email, password),
      await login(app, email, password),
    ];

    const yearIds = [draft.id, current.id, closed.id];
    const [draftClass] = await seedRooms(draft, [userId]);
    const [currentClass, currentRoom] = await seedRooms(current, [
      null,
      userId,
    ]);
    const [closedClass] = await seedRooms(closed, [userId]);
    const [draftMath, currentMath] = await db
      .insert(class_subjects)
      .values(
        [
          { class_id: draftClass.id, lessons_per_week: 4 },
          { class_id: currentClass.id, lessons_per_week: 5 },
          { class_id: closedClass.id, lessons_per_week: 3 },
          {
            class_id: currentRoom.id,
            lessons_per_week: 2,
            deleted_at: new Date(),
          },
        ].map((assignment) => ({
          ...assignment,
          subject_id: math.id,
          teacher_id: userId,
        })),
      )
      .returning();

    const getState = async () => {
      const [
        account,
        roles,
        family,
        days,
        signIns,
        rooms,
        assignments,
        history,
      ] = await Promise.all([
        db.select().from(users).where(eq(users.id, userId)),
        getRoles(userId),
        db
          .select()
          .from(parent_students)
          .where(eq(parent_students.parent_id, userId)),
        getDays(userId),
        getSignIns(userId),
        db
          .select()
          .from(classes)
          .where(inArray(classes.academic_year_id, yearIds))
          .orderBy(classes.id),
        db
          .select()
          .from(class_subjects)
          .where(eq(class_subjects.subject_id, math.id))
          .orderBy(class_subjects.id),
        getHistory(userId),
      ]);
      return {
        account,
        roles,
        family,
        days,
        signIns,
        rooms,
        assignments,
        history,
      };
    };

    const before = await getState();
    expect(before.history).toEqual([]);
    expect(before.days).toHaveLength(5);
    expect(before.signIns).toHaveLength(2);
    for (const signIn of before.signIns) {
      expect(signIn).toMatchObject({
        sessionRevokedAt: null,
        refreshId: expect.any(String),
        refreshRevokedAt: null,
      });
    }

    const proposed = await preview(userId)
      .expect(200)
      .expect('Content-Type', /json/);
    const previewBody: unknown = proposed.body;
    const previewToken = readPreviewToken(previewBody);
    expect(previewBody).toEqual({
      user: { ...teacher, roles: ['teacher', 'parent'] },
      removedRoles: ['teacher'],
      remainingRoles: ['parent'],
      deputyTerm: null,
      homerooms: [
        { room: currentRoom, year: current },
        { room: draftClass, year: draft },
      ].map(({ room, year }) => ({
        classId: room.id,
        academicYearId: year.id,
        startYear: year.start_year,
        classNumber: room.class_number,
      })),
      classSubjects: [
        { assignment: currentMath, room: currentClass, year: current },
        { assignment: draftMath, room: draftClass, year: draft },
      ].map(({ assignment, room, year }) => ({
        id: assignment.id,
        classId: room.id,
        academicYearId: year.id,
        startYear: year.start_year,
        classNumber: room.class_number,
        subjectId: math.id,
        subjectName: math.name,
        lessonsPerWeek: assignment.lessons_per_week,
      })),
      previewToken,
    });
    expect(proposed.get('Set-Cookie')).toBeUndefined();
    expect(await getState()).toEqual(before);

    const replacementId = actors.teacher.id;
    const dismissed = await confirm({
      userId,
      previewToken,
      homerooms: [currentRoom, draftClass].map(({ id }) => ({
        classId: id,
        teacherId: null,
      })),
      classSubjects: [
        { id: currentMath.id, teacherId: replacementId },
        { id: draftMath.id, teacherId: null },
      ],
    })
      .expect(201)
      .expect('Content-Type', /json/);
    expect(dismissed.get('Set-Cookie')).toBeUndefined();

    const after = await getState();
    expect(after.history).toEqual([
      {
        id: expect.any(String),
        user_id: userId,
        dismissed_by: actors.director.id,
        dismissed_at: expect.any(Date),
        removed_teacher: true,
        removed_deputy: false,
      },
    ]);
    const [history] = after.history;
    const dismissedBody: unknown = dismissed.body;
    expect(dismissedBody).toEqual({
      id: history.id,
      userId,
      dismissedBy: actors.director.id,
      dismissedAt: history.dismissed_at.toISOString(),
      removedRoles: ['teacher'],
      remainingRoles: ['parent'],
    });
    expect(after.account).toEqual(before.account);
    expect(after.roles).toEqual(
      before.roles.filter(({ role }) => role === 'parent'),
    );
    expect(after.family).toEqual(before.family);
    expect(after.days).toEqual([]);
    expect(after.signIns).toEqual(
      before.signIns.map((row) => ({
        ...row,
        sessionRevokedAt: expect.any(Date),
        refreshRevokedAt: expect.any(Date),
      })),
    );
    expect(after.rooms).toEqual(
      before.rooms.map((row) =>
        row.id === currentRoom.id || row.id === draftClass.id
          ? { ...row, homeroom_teacher_id: null, updated_at: expect.any(Date) }
          : row,
      ),
    );
    const newTeachers = new Map<number, string | null>([
      [currentMath.id, replacementId],
      [draftMath.id, null],
    ]);
    expect(after.assignments).toEqual(
      before.assignments.map((row) =>
        newTeachers.has(row.id)
          ? {
              ...row,
              teacher_id: newTeachers.get(row.id),
              updated_at: expect.any(Date),
            }
          : row,
      ),
    );

    const [{ accessToken, refreshCookie }] = oldSignIns;
    const denied = await profile(accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    const refresh = await http()
      .post('/auth/refresh')
      .set('Cookie', refreshCookie)
      .expect(401, {
        statusCode: 401,
        message: 'Требуется повторный вход',
        error: 'Unauthorized',
      });
    expect(refresh.get('Set-Cookie')).toBeUndefined();
    const fresh = await login(app, email, password);
    await profile(fresh.accessToken).expect(200, {
      ...teacher,
      login: null,
      roles: ['parent'],
    });
    await http()
      .get('/users/me/children')
      .auth(fresh.accessToken, { type: 'bearer' })
      .expect(200, [child]);

    await http()
      .patch(`/classes/${draftClass.id}/subjects/${draftMath.id}`)
      .auth(actors.deputy.accessToken, { type: 'bearer' })
      .send({ teacherId: replacementId })
      .expect(200, {
        id: draftMath.id,
        classId: draftClass.id,
        subject: { id: math.id, name: math.name },
        lessonsPerWeek: draftMath.lessons_per_week,
        teacher: {
          id: replacementId,
          name: 'Анна',
          lastName: 'Иванова',
          middleName: 'Сергеевна',
        },
      });
    expect(
      await db
        .select({ teacherId: class_subjects.teacher_id })
        .from(class_subjects)
        .where(eq(class_subjects.id, draftMath.id)),
    ).toEqual([{ teacherId: replacementId }]);
  });

  it('требует роль директора на обоих маршрутах даже от администратора с ролью завуча', async () => {
    const mixed = await seedAdult('admin-deputy', ['admin', 'deputy']);
    const { accessToken } = await login(app, mixed.email, password);
    const userId = actors.teacher.id;
    const before = await getRoles(userId);
    const input = {
      userId,
      previewToken: await tokenFor(userId),
      ...noAssignments,
    };
    for (const [url, body] of [
      [`${path}/preview`, { userId }],
      [path, input],
    ] as const) {
      const unauthorized = await http().post(url).send(body).expect(401, {
        statusCode: 401,
        message: 'Требуется авторизация',
        error: 'Unauthorized',
      });
      expect(unauthorized.get('Set-Cookie')).toBeUndefined();
      for (const token of [
        actors.admin.accessToken,
        accessToken,
        actors.deputy.accessToken,
      ]) {
        const denied = await post(url, body, token).expect(403, {
          statusCode: 403,
          message: 'Forbidden resource',
          error: 'Forbidden',
        });
        expect(denied.get('Set-Cookie')).toBeUndefined();
      }
    }
    expect(await getRoles(userId)).toEqual(before);
    expect(await getHistory(userId)).toEqual([]);
  });

  it('проверяет цель и останавливает подтверждение после появления входящей передачи admin', async () => {
    const adminTeacher = await seedAdult('admin-teacher', ['admin', 'teacher']);
    const deleted = await seedAdult('deleted-teacher', ['teacher']);
    const target = await seedAdult('admin-recipient', ['teacher', 'parent']);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deleted.id));
    const before = await getRoles(target.id);
    const input = {
      userId: target.id,
      previewToken: await tokenFor(target.id),
      ...noAssignments,
    };
    const [transfer] = await db
      .insert(admin_changes)
      .values({
        action: 'transfer',
        sender_id: actors.admin.id,
        recipient_id: target.id,
      })
      .returning();

    for (const id of [deleted.id, actors.student.id, randomUUID()]) {
      await preview(id).expect(404, {
        statusCode: 404,
        message: 'Сотрудник не найден',
        error: 'Not Found',
      });
    }
    await preview(actors.director.id.toUpperCase()).expect(403, {
      statusCode: 403,
      message: 'Нельзя уволить директора',
      error: 'Forbidden',
    });
    await preview(adminTeacher.id).expect(409, {
      statusCode: 409,
      message: 'Сначала передайте полномочия администратора',
      error: 'Conflict',
    });
    for (const pending of [preview(target.id), confirm(input)]) {
      const denied = await pending.expect(409, {
        statusCode: 409,
        message: 'Сначала отмените передачу полномочий администратора',
        error: 'Conflict',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }
    expect(
      await db
        .select()
        .from(admin_changes)
        .where(eq(admin_changes.id, transfer.id)),
    ).toEqual([transfer]);
    expect(await getRoles(target.id)).toEqual(before);
    expect(await getHistory(target.id)).toEqual([]);
  });

  it('проверяет форму подтверждения, комплект назначений и действующих учителей', async () => {
    const { id: userId } = await seedAdult('assignments', ['teacher']);
    const { id: blockedTeacherId } = await seedAdult('blocked-replacement', [
      'teacher',
    ]);
    const { id: deletedId } = await seedAdult('deleted-replacement', [
      'teacher',
    ]);
    await db
      .update(users)
      .set({ deleted_at: new Date() })
      .where(eq(users.id, deletedId));
    const [room, occupied] = await seedRooms(current, [
      userId,
      actors.teacher.id,
    ]);
    const assignment = await assignMath(room.id, userId);
    const homerooms = [{ classId: room.id, teacherId: null }];
    const classSubjects = [{ id: assignment.id, teacherId: null }];
    const withoutHomerooms = {
      userId,
      previewToken: await tokenFor(userId),
      classSubjects,
    };
    const base = { ...withoutHomerooms, homerooms };

    await post(`${path}/preview`, { userId, extra: true }).expect(400, {
      statusCode: 400,
      message: ['property extra should not exist'],
      error: 'Bad Request',
    });
    for (const [payload, message] of [
      [
        withoutHomerooms,
        [
          'each value in homerooms must be an object',
          'homerooms must be an array',
        ],
      ],
      [
        { ...base, homerooms: [{ classId: room.id }] },
        ['homerooms.0.teacherId must be a UUID'],
      ],
      [
        { ...base, classSubjects: [{ id: 0, teacherId: null }] },
        ['classSubjects.0.id must be a positive number'],
      ],
      [
        { ...base, classSubjects: [{ ...classSubjects[0], extra: true }] },
        ['classSubjects.0.property extra should not exist'],
      ],
    ] as const) {
      await confirm(payload).expect(400, {
        statusCode: 400,
        message,
        error: 'Bad Request',
      });
    }
    for (const assignments of [
      { homerooms: [], classSubjects },
      {
        homerooms: [
          ...homerooms,
          { classId: room.id.toUpperCase(), teacherId: null },
        ],
        classSubjects,
      },
      {
        homerooms,
        classSubjects: [{ id: assignment.id + 1, teacherId: null }],
      },
    ]) {
      await confirm({ ...base, ...assignments }).expect(400, {
        statusCode: 400,
        message: 'Укажите каждое назначение сотрудника ровно один раз',
        error: 'Bad Request',
      });
    }
    for (const teacherId of [
      userId.toUpperCase(),
      actors.parent.id,
      deletedId,
      randomUUID(),
    ]) {
      await confirm({
        ...base,
        classSubjects: [{ id: assignment.id, teacherId }],
      }).expect(400, {
        statusCode: 400,
        message: 'Укажите другого действующего учителя',
        error: 'Bad Request',
      });
    }
    await confirm({
      ...base,
      homerooms: [{ classId: room.id, teacherId: actors.teacher.id }],
    }).expect(409, {
      statusCode: 409,
      message:
        'Этот учитель уже классный руководитель другого класса в этом учебном году',
      error: 'Conflict',
    });
    expect(
      await db
        .select()
        .from(classes)
        .where(eq(classes.academic_year_id, current.id))
        .orderBy(classes.class_number),
    ).toEqual([room, occupied]);
    expect(
      await db
        .select()
        .from(class_subjects)
        .where(eq(class_subjects.id, assignment.id)),
    ).toEqual([assignment]);
    expect(await getHistory(userId)).toEqual([]);

    const blocks = await db
      .insert(account_blocks)
      .values(
        [userId, blockedTeacherId].map((id) => ({
          user_id: id,
          blocked_by: actors.admin.id,
        })),
      )
      .returning();
    await confirm({
      ...base,
      userId: userId.toUpperCase(),
      homerooms: [{ classId: room.id.toUpperCase(), teacherId: null }],
      classSubjects: [
        { id: assignment.id, teacherId: blockedTeacherId.toUpperCase() },
      ],
    }).expect(201);
    expect(
      await db
        .select({ teacherId: class_subjects.teacher_id })
        .from(class_subjects)
        .where(eq(class_subjects.id, assignment.id)),
    ).toEqual([{ teacherId: blockedTeacherId }]);
    const remainingBlocks = await db
      .select()
      .from(account_blocks)
      .where(
        inArray(
          account_blocks.id,
          blocks.map(({ id }) => id),
        ),
      );
    expect(remainingBlocks).toHaveLength(2);
    expect(remainingBlocks).toEqual(expect.arrayContaining(blocks));
  });

  it('показывает будущее замещение и снимает его вместе с teacher, оставляя parent', async () => {
    const target = await seedAdult('future-deputy', ['teacher', 'parent']);
    const today = sql`(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Moscow')::date`;
    const [term] = await db
      .insert(users_roles)
      .values({
        user_id: target.id,
        role: 'deputy',
        start_date: sql`${today} + 1`,
        end_date: sql`${today} + 3`,
      })
      .returning();
    const expired = await seedAdult('expired-deputy', ['deputy']);
    await db
      .update(users_roles)
      .set({
        start_date: sql`${today} - 2`,
        end_date: sql`${today} - 1`,
      })
      .where(
        and(
          eq(users_roles.user_id, expired.id),
          eq(users_roles.role, 'deputy'),
        ),
      );
    await preview(expired.id).expect(409, {
      statusCode: 409,
      message: 'У сотрудника нет рабочих ролей',
      error: 'Conflict',
    });
    const response = await preview(target.id).expect(200);
    const body: unknown = response.body;
    const previewToken = readPreviewToken(body);
    expect(body).toEqual({
      user: { ...target, roles: ['teacher', 'parent'] },
      removedRoles: ['teacher', 'deputy'],
      remainingRoles: ['parent'],
      deputyTerm: { startDate: term.start_date, endDate: term.end_date },
      ...noAssignments,
      previewToken,
    });
    await db
      .update(users_roles)
      .set({ end_date: sql`${today} + 4` })
      .where(
        and(eq(users_roles.user_id, target.id), eq(users_roles.role, 'deputy')),
      );
    const input = { userId: target.id, previewToken, ...noAssignments };
    await confirm(input).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    await confirm({ ...input, previewToken: await tokenFor(target.id) }).expect(
      201,
    );
    expect((await getRoles(target.id)).map(({ role }) => role)).toEqual([
      'parent',
    ]);
    expect(await getHistory(target.id)).toEqual([
      expect.objectContaining({ removed_teacher: true, removed_deputy: true }),
    ]);
  });

  it('отклоняет старое увольнение после смены нагрузки и повторного приёма учителя', async () => {
    const target = await seedAdult('stale-tab', ['teacher', 'parent']);
    const userId = target.id;
    const original = {
      userId,
      previewToken: await tokenFor(userId),
      ...noAssignments,
    };
    const [room] = await seedRooms(current, [userId]);
    await confirm(original).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    const input = {
      userId,
      previewToken: await tokenFor(userId),
      classSubjects: [],
      homerooms: [{ classId: room.id, teacherId: null }],
    };
    await confirm(input).expect(201);
    await confirm(input).expect(409, {
      statusCode: 409,
      message: 'У сотрудника нет рабочих ролей',
      error: 'Conflict',
    });
    const history = await getHistory(userId);
    expect(history).toHaveLength(1);

    await post(`/users/${userId}/roles`, { role: 'teacher' }).expect(409, {
      statusCode: 409,
      message: 'Для возвращения сотрудника оформите повторный приём',
      error: 'Conflict',
    });
    expect(await getRoles(userId)).toEqual([
      expect.objectContaining({ role: 'parent' }),
    ]);
    expect(await getDays(userId)).toEqual([]);
    await post(`${path}/${history[0].id}/rehire`, {
      roles: ['teacher'],
    }).expect(201);
    const days = await getDays(userId);
    expect(days).toHaveLength(5);
    await confirm(original).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    expect(await getHistory(userId)).toEqual(history);
    expect(await getDays(userId)).toEqual(days);
  });

  it('после ожидания блокировки проверяет роль директора и привязку предпросмотра к автору', async () => {
    const target = await seedAdult('lose-director-target', ['teacher']);
    const next = await seedAdult('next-director', ['parent']);
    const { accessToken } = await login(app, next.email, password);
    const directorId = actors.director.id;
    const [directorRole] = await getRoles(directorId);
    const input = {
      userId: target.id,
      previewToken: await tokenFor(target.id),
      ...noAssignments,
    };
    const before = await getRoles(target.id);
    onTestFinished(async () => {
      await db.transaction(async (tx) => {
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, next.id),
              eq(users_roles.role, 'director'),
            ),
          );
        await tx.insert(users_roles).values(directorRole).onConflictDoNothing();
      });
    });
    const [denied] = await runWithLock(
      db,
      async (tx) => {
        await lockAcademicYear(current.id)(tx);
        await tx
          .delete(users_roles)
          .where(
            and(
              eq(users_roles.user_id, directorId),
              eq(users_roles.role, 'director'),
            ),
          );
        await tx
          .insert(users_roles)
          .values({ user_id: next.id, role: 'director' });
      },
      [confirm(input)],
    );
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({
      statusCode: 403,
      message: 'Недостаточно прав для увольнения сотрудника',
      error: 'Forbidden',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    await confirm(input, accessToken).expect(409, {
      statusCode: 409,
      message: 'Предварительный просмотр устарел',
      error: 'Conflict',
    });
    expect(await getRoles(target.id)).toEqual(before);
    expect(await getHistory(target.id)).toEqual([]);
  });

  it('записывает только одно увольнение при двух одновременных подтверждениях', async () => {
    const { id: userId } = await seedAdult('confirm-race', ['teacher']);
    const input = {
      userId,
      previewToken: await tokenFor(userId),
      ...noAssignments,
    };
    const responses = await runWithLock(db, lockAcademicYear(current.id), [
      confirm(input),
      confirm(input),
    ]);
    const [created, denied] = responses.sort((a, b) => a.status - b.status);
    const history = await getHistory(userId);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      user_id: userId,
      dismissed_by: actors.director.id,
      removed_teacher: true,
      removed_deputy: false,
    });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: history[0].id,
      userId,
      dismissedBy: actors.director.id,
      dismissedAt: history[0].dismissed_at.toISOString(),
      removedRoles: ['teacher'],
      remainingRoles: [],
    });
    expect(denied.status).toBe(409);
    expect(denied.body).toEqual({
      statusCode: 409,
      message: 'У сотрудника нет рабочих ролей',
      error: 'Conflict',
    });
    for (const response of responses) {
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(await getRoles(userId)).toEqual([]);
    expect(await getDays(userId)).toEqual([]);
  });

  it.each([
    ['увольнение', true],
    ['изменение выпускного класса', false],
  ] as const)(
    'учитывает полномочия завуча, когда первым завершилось %s',
    async (_label, dismissFirst) => {
      const former = await seedAdult(
        `dismissal-max-class-${dismissFirst ? 'first' : 'last'}`,
        ['deputy'],
      );
      const { accessToken } = await login(app, former.email, password);
      const input = {
        userId: former.id,
        previewToken: await tokenFor(former.id),
        ...noAssignments,
      };
      onTestFinished(async () => {
        await db
          .update(academic_years)
          .set({
            max_class_number: draft.max_class_number,
            updated_at: draft.updated_at,
          })
          .where(eq(academic_years.id, draft.id));
      });
      const maxClassNumber = draft.max_class_number + 1;
      const patchLimit = http()
        .patch(`/academic-years/${draft.id}/max-class-number`)
        .auth(accessToken, { type: 'bearer' })
        .send({ maxClassNumber })
        .expect('Content-Type', /json/);
      const dismissal = confirm(input)
        .expect('Content-Type', /json/)
        .expect(201);
      const responses = await runInLockQueue(
        db,
        lockAcademicYear(draft.id),
        dismissFirst
          ? [
              dismissal,
              patchLimit.expect(403, {
                statusCode: 403,
                message: 'Forbidden resource',
                error: 'Forbidden',
              }),
            ]
          : [
              patchLimit.expect(200, {
                id: draft.id,
                startYear: draft.start_year,
                maxClassNumber,
              }),
              dismissal,
            ],
      );
      for (const response of responses) {
        expect(response.get('Set-Cookie')).toBeUndefined();
      }
      const dismissed = responses[dismissFirst ? 0 : 1];
      const history = await getHistory(former.id);
      expect(history).toHaveLength(1);
      expect(dismissed.body).toEqual({
        id: history[0].id,
        userId: former.id,
        dismissedBy: actors.director.id,
        dismissedAt: history[0].dismissed_at.toISOString(),
        removedRoles: ['deputy'],
        remainingRoles: [],
      });
      expect(await getRoles(former.id)).toEqual([]);
      expect(
        await db
          .select()
          .from(academic_years)
          .where(eq(academic_years.id, draft.id)),
      ).toEqual([
        {
          ...draft,
          max_class_number: dismissFirst
            ? draft.max_class_number
            : maxClassNumber,
          updated_at: dismissFirst ? draft.updated_at : expect.any(Date),
        },
      ]);
    },
    10_000,
  );

  it('после увольнения завуча отклоняет его ожидающие правки и требует повторного приёма для назначения', async () => {
    const former = await seedAdult('dismissed-deputy', ['deputy']);
    const userId = former.id;
    const signIn = await login(app, former.email, password);
    const [room] = await seedRooms(current, [null]);
    const [subject] = await db
      .insert(class_subjects)
      .values({
        class_id: room.id,
        subject_id: math.id,
        lessons_per_week: 5,
      })
      .returning();
    const input = {
      userId,
      previewToken: await tokenFor(userId),
      ...noAssignments,
    };
    const teacherId = actors.teacher.id;
    const [dismissed, ...denied] = await runInLockQueue(
      db,
      lockAcademicYear(current.id),
      [
        confirm(input).expect('Content-Type', /json/),
        http()
          .patch(`/classes/${room.id}/homeroom-teacher`)
          .auth(signIn.accessToken, { type: 'bearer' })
          .send({ homeroomTeacherId: teacherId })
          .expect('Content-Type', /json/),
        http()
          .patch(`/classes/${room.id}/subjects/${subject.id}`)
          .auth(signIn.accessToken, { type: 'bearer' })
          .send({ teacherId })
          .expect('Content-Type', /json/),
      ],
    );
    const history = await getHistory(userId);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      user_id: userId,
      dismissed_by: actors.director.id,
      removed_teacher: false,
      removed_deputy: true,
    });
    expect(dismissed.status).toBe(201);
    expect(dismissed.body).toEqual({
      id: history[0].id,
      userId,
      dismissedBy: actors.director.id,
      dismissedAt: history[0].dismissed_at.toISOString(),
      removedRoles: ['deputy'],
      remainingRoles: [],
    });
    expect(dismissed.get('Set-Cookie')).toBeUndefined();
    for (const response of denied) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        statusCode: 403,
        message: 'Недостаточно прав для изменения назначений в классах',
        error: 'Forbidden',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    }
    expect(
      await db.select().from(classes).where(eq(classes.id, room.id)),
    ).toEqual([room]);
    expect(
      await db
        .select()
        .from(class_subjects)
        .where(eq(class_subjects.id, subject.id)),
    ).toEqual([subject]);
    expect(await getRoles(userId)).toEqual([]);
    await profile(signIn.accessToken).expect(401, {
      statusCode: 401,
      message: 'Требуется авторизация',
      error: 'Unauthorized',
    });
    await http()
      .post('/auth/login')
      .send({ identifier: former.email, password })
      .expect(401, {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      });

    await http()
      .get('/deputies')
      .auth(actors.director.accessToken, { type: 'bearer' })
      .query({ search: former.email })
      .expect(200, {
        items: [
          {
            user: { ...former, roles: [] },
            status: 'former',
            startDate: null,
            endDate: null,
          },
        ],
        page: 1,
        limit: 20,
        total: 1,
      });
    await post('/deputies/preview', { userId }).expect(409, {
      statusCode: 409,
      message: 'Для возвращения сотрудника оформите повторный приём',
      error: 'Conflict',
    });
  });

  it('откатывает назначения, роли, график и отзыв входа при отказе записать историю', async () => {
    const target = await seedAdult('history-rollback', ['teacher', 'parent']);
    const userId = target.id;
    const signedIn = await login(app, target.email, password);
    const [room] = await seedRooms(current, [userId]);
    const assignment = await assignMath(room.id, userId);
    const before = await Promise.all([
      getRoles(userId),
      getDays(userId),
      getSignIns(userId),
    ]);
    const input = {
      userId,
      previewToken: await tokenFor(userId),
      homerooms: [{ classId: room.id, teacherId: null }],
      classSubjects: [{ id: assignment.id, teacherId: actors.teacher.id }],
    };
    await rejectTableWrites(
      db,
      staff_dismissals,
      'staff_dismissals_test_reject_history',
      eq(staff_dismissals.user_id, userId),
    );
    const denied = await confirm(input).expect(400, {
      statusCode: 400,
      message: 'Неверные данные',
      error: 'Bad Request',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await getHistory(userId)).toEqual([]);
    expect(
      await Promise.all([
        getRoles(userId),
        getDays(userId),
        getSignIns(userId),
      ]),
    ).toEqual(before);
    expect(
      await db.select().from(classes).where(eq(classes.id, room.id)),
    ).toEqual([room]);
    expect(
      await db
        .select()
        .from(class_subjects)
        .where(eq(class_subjects.id, assignment.id)),
    ).toEqual([assignment]);
    await profile(signedIn.accessToken).expect(200, {
      ...target,
      login: null,
      roles: ['teacher', 'parent'],
    });
  });

  it('закрепляет в PostgreSQL участников увольнения и наличие снятой рабочей роли', async () => {
    const userId = actors.teacher.id;
    const dismissedBy = actors.director.id;
    const row = {
      user_id: userId,
      dismissed_by: dismissedBy,
      removed_teacher: true,
      removed_deputy: false,
    };
    for (const [invalid, code, constraint] of [
      [
        { ...row, removed_teacher: false },
        '23514',
        'staff_dismissals_removed_roles',
      ],
      [
        { ...row, dismissed_by: userId },
        '23514',
        'staff_dismissals_no_self_dismissal',
      ],
      [
        { ...row, user_id: randomUUID() },
        '23503',
        'staff_dismissals_user_id_users_id_fk',
      ],
      [
        { ...row, dismissed_by: randomUUID() },
        '23503',
        'staff_dismissals_dismissed_by_users_id_fk',
      ],
    ] as const) {
      await expect(
        db.insert(staff_dismissals).values(invalid),
      ).rejects.toMatchObject({
        cause: { code, constraint },
      });
    }
    expect(await getHistory(userId)).toEqual([]);
  });
});
