import assert from 'node:assert/strict';
import { drive } from '../http.mjs';

export function reads({ call, people, data }) {
  async function profile(person) {
    const user = await call(person, 'GET', '/users/me');
    assert.ok(
      user.id === person.id && (user.email ?? user.login) === person.identifier,
    );
    assert.deepEqual(user.roles, [person.role]);
  }
  async function email(person) {
    const state = await call(person, 'GET', '/auth/email');
    assert.ok(
      state.email === person.identifier && state.verified === person.verified,
    );
    assert.equal(state.passwordIsTemporary, true);
    assert.equal(Object.keys(state).length, 3);
  }
  async function queue() {
    const page = await call(people[0], 'GET', '/email-jobs');
    assert.equal(page.total, 151);
    assert.equal(page.items.length, 20);
    assert.ok(
      page.items[0].id === data.retryId && page.items[0].status === 'failed',
    );
    assert.ok(page.items.slice(1).every((item) => item.status === 'sent'));
    for (const item of page.items) {
      assert.deepEqual(Object.keys(item).sort(), [
        'attempts',
        'createdAt',
        'errorCode',
        'expiresAt',
        'id',
        'kind',
        'nextAttemptAt',
        'sentAt',
        'status',
      ]);
    }
  }
  // При неполной нагрузке берём разные роли, а не только первые записи.
  const readers = people.map((_, i) => people[(i * 37) % people.length]);
  function browse(person, index, step) {
    if (person.role === 'admin' && step % 3 === 0) return queue();
    if (person.role === 'student' || (step + index) % 2 === 0)
      return profile(person);
    return email(person);
  }
  // Эта группа не меняет пароли и адреса во время конкурентной записи.
  const unaffected = [
    ...people.slice(3, 20),
    ...people.slice(50, 80),
    ...people.slice(90),
  ];
  return {
    traffic: (count, ms, paced = true) =>
      drive(readers.slice(0, count), ms, paced, browse),
    wave: () =>
      Promise.all(unaffected.map((person, i) => browse(person, i, 0))),
    controls: [() => profile(people[20]), () => email(people[20]), queue],
  };
}
