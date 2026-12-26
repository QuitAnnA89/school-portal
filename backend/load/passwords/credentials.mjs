import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export function assertResponse(actual, expected, message) {
  assert.ok(isDeepStrictEqual(actual, expected), message);
}

export async function checkLogin(call, identifier, password, status = 200) {
  const body = await call(
    null,
    'POST',
    '/auth/login',
    { identifier, password },
    status,
  );
  if (status === 401) {
    assertResponse(
      body,
      {
        statusCode: 401,
        message: 'Неверный логин или пароль',
        error: 'Unauthorized',
      },
      'Вход с прежними данными должен вернуть общий отказ',
    );
    return;
  }
  assert.ok(
    body &&
      Object.keys(body).length === 1 &&
      typeof body.accessToken === 'string' &&
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(body.accessToken),
    'Успешный вход должен вернуть только access-токен',
  );
}

export async function checkPasswordChanges(
  { call, sql, data },
  changes,
  controls = [],
) {
  const expected = [
    ...changes.map(({ person, changedBy, temporary }) => ({
      id: person.id,
      password_is_temporary: temporary,
      changed_by: [changedBy],
      sessions: 1,
      open_sessions: 0,
      refresh_tokens: 1,
      open_refresh_tokens: 0,
    })),
    ...controls.map(({ id }) => ({
      id,
      password_is_temporary: true,
      changed_by: [],
      sessions: 1,
      open_sessions: 1,
      refresh_tokens: 1,
      open_refresh_tokens: 1,
    })),
  ].toSorted((left, right) => left.id.localeCompare(right.id));

  const state = await sql(
    `select u.id, u.password_is_temporary,
            array(select changed_by from password_changes where user_id = u.id) as changed_by,
            (select count(*)::int from sessions where user_id = u.id) as sessions,
            (select count(*)::int from sessions where user_id = u.id and revoked_at is null) as open_sessions,
            (select count(*)::int from refresh_tokens r join sessions s on s.id = r.session_id
             where s.user_id = u.id) as refresh_tokens,
            (select count(*)::int from refresh_tokens r join sessions s on s.id = r.session_id
             where s.user_id = u.id and r.revoked_at is null) as open_refresh_tokens
     from users u where u.id = any($1::uuid[]) order by u.id`,
    [expected.map(({ id }) => id)],
  );
  assert.deepEqual(state, expected);

  for (let offset = 0; offset < changes.length; offset += 4) {
    await Promise.all(
      changes.slice(offset, offset + 4).map(async ({ person, password }) => {
        assertResponse(
          await call(person, 'GET', '/users/me', undefined, 401),
          {
            statusCode: 401,
            message: 'Требуется авторизация',
            error: 'Unauthorized',
          },
          'Прежний access-токен должен быть отозван',
        );
        await checkLogin(call, person.identifier, data.password, 401);
        await checkLogin(call, person.identifier, password);
      }),
    );
  }
}

function readTemporaryPassword(body) {
  assert.ok(
    body &&
      Object.keys(body).length === 1 &&
      typeof body.temporaryPassword === 'string' &&
      /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{8}$/.test(
        body.temporaryPassword,
      ),
    'Ответ должен содержать только временный пароль из восьми допустимых символов',
  );
  return body.temporaryPassword;
}

export async function credentials({ call, sql, people, data }) {
  const staff = people.slice(0, 3);
  const parents = people.slice(40, 50);
  const students = people.slice(80, 90);

  const [deniedGeneration, deniedSelfIssue, deniedStudentIssue] =
    await Promise.all([
      call(
        parents[0],
        'POST',
        '/auth/generate-temporary-password',
        undefined,
        403,
      ),
      call(
        staff[2],
        'POST',
        '/auth/issue-temporary-password',
        { userId: staff[2].id },
        403,
      ),
      call(
        students[0],
        'POST',
        '/auth/issue-temporary-password',
        { userId: students[1].id },
        403,
      ),
      ...staff.map(async (actor) => {
        readTemporaryPassword(
          await call(actor, 'POST', '/auth/generate-temporary-password'),
        );
      }),
    ]);
  assertResponse(
    deniedGeneration,
    {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    },
    'Родитель не может сгенерировать пароль для новой записи',
  );
  assertResponse(
    deniedSelfIssue,
    {
      statusCode: 403,
      message: 'Недостаточно прав для выдачи временного пароля',
      error: 'Forbidden',
    },
    'Завуч не может выдать временный пароль себе',
  );
  assertResponse(
    deniedStudentIssue,
    {
      statusCode: 403,
      message: 'Forbidden resource',
      error: 'Forbidden',
    },
    'Ученик не может выдать временный пароль другому ученику',
  );

  const changes = await Promise.all([
    ...parents.map(async (person) => {
      const password = randomBytes(18).toString('base64url');
      assertResponse(
        await call(
          person,
          'POST',
          '/auth/change-password',
          {
            currentPassword: data.password,
            newPassword: password,
          },
          204,
        ),
        undefined,
        'Смена пароля должна вернуть пустой ответ',
      );
      return { person, password, changedBy: person.id, temporary: false };
    }),
    ...students.map(async (person, index) => {
      const actor = staff[index % staff.length];
      const password = readTemporaryPassword(
        await call(actor, 'POST', '/auth/issue-temporary-password', {
          userId: person.id,
        }),
      );
      return { person, password, changedBy: actor.id, temporary: true };
    }),
  ]);

  await checkPasswordChanges({ call, sql, data }, changes, staff);
}
