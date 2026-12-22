import { hashPassword } from '@/common/security/index.js';
import { UsersRepository } from '@/features/users/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  subjects,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, deleteUsersByIds, login } from './utils/index.js';

const email = 'guards-deputy@school.test';
const password = 'password';

describe('Проверка доступа (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let userId: string;
  let accessToken: string;
  let draftYearId: number;
  let closedYearId: number;
  let currentYearId: number;

  const auth = (token = accessToken) => `Bearer ${token}`;
  const getClasses = (yearId: number, token?: string) =>
    request(app.getHttpServer())
      .get(`/classes?academicYearId=${yearId}`)
      .set('Authorization', auth(token));

  const removeDeputy = () =>
    db
      .delete(users_roles)
      .where(
        and(eq(users_roles.user_id, userId), eq(users_roles.role, 'deputy')),
      );

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);

    const repository = app.get(UsersRepository);
    const user = await repository.createWithRoles(
      {
        email,
        password_hash: await hashPassword(password),
        name: 'Ольга',
        middle_name: 'Сергеевна',
        last_name: 'Смирнова',
      },
      ['admin', 'deputy', 'teacher'],
    );
    userId = user.id;
    accessToken = (await login(app, email, password)).accessToken;

    const [closed, current, draft] = await db
      .insert(academic_years)
      .values([
        { start_year: 2049, status: 'closed' },
        { start_year: 2050, status: 'current' },
        { start_year: 2051, status: 'draft' },
      ])
      .returning({ id: academic_years.id });
    closedYearId = closed.id;
    currentYearId = current.id;
    draftYearId = draft.id;
  });

  beforeEach(async () => {
    await db
      .insert(users_roles)
      .values({ user_id: userId, role: 'deputy' })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await db.delete(subjects).where(eq(subjects.name, 'Астрономия'));
    await db
      .delete(academic_years)
      .where(
        inArray(academic_years.id, [closedYearId, currentYearId, draftYearId]),
      );
    await deleteUsersByIds(db, [userId]);
    await app.close();
  });

  it('снятие deputy лишает старый JWT прав завуча при сохранении admin и teacher', async () => {
    await getClasses(draftYearId).expect(200, []);
    await removeDeputy();

    const denied = await request(app.getHttpServer())
      .post('/subjects')
      .set('Authorization', auth())
      .send({ name: 'Астрономия' })
      .expect(403, {
        statusCode: 403,
        message: 'Forbidden resource',
        error: 'Forbidden',
      });
    expect(denied.get('Set-Cookie')).toBeUndefined();
    expect(await db.$count(subjects, eq(subjects.name, 'Астрономия'))).toBe(0);

    await request(app.getHttpServer())
      .get('/subjects')
      .set('Authorization', auth())
      .expect(200, []);

    await getClasses(currentYearId).expect(200, []);
    for (const yearId of [draftYearId, closedYearId]) {
      const denied = await getClasses(yearId).expect(403, {
        statusCode: 403,
        message: 'Нет доступа к классам этого учебного года',
        error: 'Forbidden',
      });
      expect(denied.get('Set-Cookie')).toBeUndefined();
    }

    await request(app.getHttpServer())
      .get('/teacher-working-days/me')
      .set('Authorization', auth())
      .expect(200, {
        teacherId: userId,
        name: 'Ольга',
        middleName: 'Сергеевна',
        lastName: 'Смирнова',
        weekdays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      });

    const profile = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', auth())
      .expect(200);
    const body: unknown = profile.body;
    expect(body).toHaveProperty('roles.length', 2);
    expect(body).toEqual({
      id: userId,
      email,
      login: null,
      name: 'Ольга',
      middleName: 'Сергеевна',
      lastName: 'Смирнова',
      roles: expect.arrayContaining(['admin', 'teacher']),
    });
  });

  it('выдача роли тем же JWT открывает ранее запрещённое действие', async () => {
    await removeDeputy();

    const teacherToken = (await login(app, email, password)).accessToken;

    const denied = await getClasses(draftYearId, teacherToken).expect(403, {
      statusCode: 403,
      message: 'Нет доступа к классам этого учебного года',
      error: 'Forbidden',
    });
    expect(denied.get('Set-Cookie')).toBeUndefined();

    await db.insert(users_roles).values([{ user_id: userId, role: 'deputy' }]);

    await getClasses(draftYearId, teacherToken).expect(200, []);
  });
});
