import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  assertResponse,
  checkLogin,
  checkPasswordChanges,
} from './credentials.mjs';

function recipients(people) {
  return {
    verifications: people.slice(20, 30).map((person, index) => {
      const changingAddress = index >= 5;
      return {
        person,
        email: changingAddress
          ? `changed${20 + index}@school.test`
          : person.identifier,
        actor: changingAddress ? people[2] : person,
        changingAddress,
      };
    }),
    resets: people.slice(30, 40),
  };
}

async function checkLinks(sql, { verifications, resets }, consumed) {
  const expected = [
    ...verifications.map(({ person, email, actor, changingAddress }) => ({
      user_id: person.id,
      kind: 'verify_email',
      requested_by: actor.id,
      previous_email: person.identifier,
      target_email: email,
      current_email: consumed ? email : person.identifier,
      verified: consumed || person.verified,
      used: consumed,
      revoked: false,
      notifications: consumed && changingAddress ? 1 : 0,
    })),
    ...resets.map(({ id, identifier }) => ({
      user_id: id,
      kind: 'reset_password',
      requested_by: null,
      previous_email: null,
      target_email: identifier,
      current_email: identifier,
      verified: true,
      used: consumed,
      revoked: false,
      notifications: 0,
    })),
  ].toSorted((left, right) => left.user_id.localeCompare(right.user_id));

  const actual = await sql(
    `select j.user_id, j.kind, v.requested_by, v.previous_email,
            coalesce(v.email, r.email) as target_email, u.email as current_email,
            u.email_verified_at is not null as verified,
            coalesce(v.used_at, r.used_at) is not null as used,
            coalesce(v.revoked_at, r.revoked_at) is not null as revoked,
            (select count(*)::int from email_jobs n
             where n.kind = 'email_changed' and n.verification_id = v.id) as notifications
     from email_jobs j join users u on u.id = j.user_id
     left join email_verification_tokens v on v.id = j.verification_id
     left join password_reset_tokens r on r.id = j.reset_id
     where j.kind in ('verify_email', 'reset_password') order by j.user_id`,
  );
  assertResponse(
    actual,
    expected,
    'Задания, ссылки, текущие адреса и уведомления должны соответствовать получателям',
  );
}

export async function requestLinks({ call, sql, people }) {
  const state = recipients(people);
  const responses = await Promise.all([
    ...state.verifications.map(({ actor, person, email, changingAddress }) =>
      changingAddress
        ? call(
            actor,
            'POST',
            `/users/${person.id}/email`,
            { email },
            202,
            'POST /users/:userId/email',
          )
        : call(person, 'POST', '/auth/email/request', { email }, 202),
    ),
    ...[
      ...state.resets.map(({ identifier }) => identifier),
      people[0].identifier,
      'missing@school.test',
    ].map((email) =>
      call(null, 'POST', '/auth/forgot-password', { email }, 202),
    ),
  ]);
  assert.ok(
    responses.every((response) => response === undefined),
    'Принятые запросы писем должны вернуть пустой ответ',
  );
  await checkLinks(sql, state, false);
}

function readToken(getToken, email) {
  const token = getToken(email);
  assert.ok(
    typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token),
    'Письмо должно содержать токен нужного формата',
  );
  return token;
}

export async function consumeLinks({ call, sql, people, data }, getToken) {
  const state = recipients(people);
  const verifications = state.verifications.map((recipient) => ({
    ...recipient,
    token: readToken(getToken, recipient.email),
  }));
  const changes = state.resets.map((person) => ({
    person,
    password: randomBytes(18).toString('base64url'),
    token: readToken(getToken, person.identifier),
    changedBy: person.id,
    temporary: false,
  }));
  const responses = await Promise.all([
    ...verifications.map(({ token }) =>
      call(null, 'POST', '/auth/email/confirm', { token }, 204),
    ),
    ...changes.map(({ token, password }) =>
      call(
        null,
        'POST',
        '/auth/reset-password',
        { token, newPassword: password },
        204,
      ),
    ),
  ]);
  assert.ok(
    responses.every((response) => response === undefined),
    'Все действующие ссылки должны погашаться с пустым ответом',
  );

  const [reset] = changes;
  const replays = await Promise.all([
    call(
      null,
      'POST',
      '/auth/email/confirm',
      { token: verifications[0].token },
      400,
    ),
    call(
      null,
      'POST',
      '/auth/reset-password',
      {
        token: reset.token,
        newPassword: randomBytes(18).toString('base64url'),
      },
      400,
    ),
  ]);
  for (const response of replays) {
    assertResponse(
      response,
      {
        statusCode: 400,
        message: 'Ссылка недействительна или устарела',
        error: 'Bad Request',
      },
      'Повторное использование ссылки должно быть отклонено',
    );
  }

  await checkLinks(sql, state, true);
  await checkPasswordChanges(
    { call, sql, data },
    changes,
    verifications.map(({ person }) => person),
  );

  await Promise.all(
    verifications.map(async ({ person, email }) => {
      assertResponse(
        await call(person, 'GET', '/auth/email'),
        {
          email,
          verified: true,
          passwordIsTemporary: true,
        },
        'Подтверждённый адрес должен быть доступен в прежнем сеансе',
      );
    }),
  );
  for (const { person, email, changingAddress } of verifications) {
    if (changingAddress) {
      await checkLogin(call, person.identifier, data.password, 401);
      await checkLogin(call, email, data.password);
    }
  }
}
