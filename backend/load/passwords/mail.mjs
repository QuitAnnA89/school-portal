import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { distribution } from '../http.mjs';

export async function testMail({ call, people, data }) {
  const [admin] = people;
  const [created, ...retries] = await Promise.all([
    call(admin, 'POST', '/email-jobs/test', undefined, 202),
    ...Array.from({ length: 2 }, () =>
      call(
        admin,
        'POST',
        '/email-jobs/' + data.retryId + '/retry',
        undefined,
        [202, 409],
      ),
    ),
  ]);
  assert.ok(typeof created.id === 'string' && created.id !== data.retryId);
  assert.deepEqual(
    retries.find((row) => row.id),
    { id: data.retryId },
  );
  assert.deepEqual(
    retries.find((row) => !row.id),
    {
      statusCode: 409,
      message: 'Повторная отправка недоступна',
      error: 'Conflict',
    },
  );
}

// Ожидание реального планировщика и чтение Mailpit не входят в RPS портала.
export function mailbox(port, { sql, people, results }) {
  const read = async (path) => {
    const response = await fetch(
      'http://127.0.0.1:' + port + '/api/v1/' + path,
      {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      },
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const tokens = new Map();
  const seen = new Set();
  const notifications = new Set();
  let tests = 0;
  async function collect(expected) {
    const until = performance.now() + 60000;
    for (;;) {
      const [{ sent }] = await sql(
        "select count(*)::int - 150 as sent from email_jobs where status='sent'",
      );
      if (sent >= expected) break;
      assert.ok(
        performance.now() < until,
        'Очередь не завершила отправку за минуту',
      );
      await wait(250);
    }
    const { messages, total } = await read('messages?limit=50');
    assert.equal(total, expected);
    assert.equal(messages.length, expected);
    for (const { ID } of messages) {
      if (seen.has(ID)) continue;
      seen.add(ID);
      const { To, Subject, Text } = await read('message/' + ID);
      assert.equal(To.length, 1);
      const email = To[0].Address;
      if (Subject === 'Проверка почты школьного портала') {
        assert.ok(email === people[0].identifier);
        tests++;
      } else if (Subject === 'Адрес почты изменён') {
        assert.ok(!Text.includes('http') && !Text.includes('@'));
        notifications.add(email);
      } else {
        const reset = Subject === 'Восстановление пароля';
        assert.ok(reset || Subject === 'Подтверждение почты');
        const [link] = Text.match(/https:\/\/\S+/g) ?? [];
        const prefix =
          'https://portal.school.test/' +
          (reset ? 'login#reset-password=' : 'profile#verify-email=');
        assert.ok(link?.startsWith(prefix));
        const token = link.slice(prefix.length);
        assert.ok(/^[\w-]{43}$/.test(token) && !tokens.has(email));
        tokens.set(email, token);
      }
    }
    assert.equal(tests, 2);
    assert.equal(tokens.size, 20);
    assert.equal(new Set(tokens.values()).size, 20);
  }
  return {
    async links() {
      await collect(22);
      return (email) => {
        assert.ok(tokens.has(email), 'Нет письма по ожидаемому адресу');
        return tokens.get(email);
      };
    },
    async finish() {
      await collect(27);
      assert.equal(notifications.size, 5);
      assert.ok(
        people
          .slice(25, 30)
          .every((person) => notifications.has(person.identifier)),
      );
      const times = await sql(`
        select kind, extract(epoch from (sent_at - created_at))::float8 * 1000 ms
        from email_jobs where kind <> 'test' and status = 'sent'
      `);
      results.deliveryMs = Object.fromEntries(
        Object.entries(Object.groupBy(times, (row) => row.kind)).map(
          ([kind, rows]) => [kind, distribution(rows.map((row) => row.ms))],
        ),
      );
      assert.equal(results.deliveryMs.verify_email.n, 10);
      assert.equal(results.deliveryMs.reset_password.n, 10);
      assert.equal(results.deliveryMs.email_changed.n, 5);
    },
  };
}
