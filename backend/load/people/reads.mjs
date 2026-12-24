import assert from 'node:assert/strict';
import { drizzle } from 'drizzle-orm/node-postgres';
import { UsersRepository } from '../../dist/features/users/index.js';
import { StudentArchiveRepository } from '../../dist/features/student-archive/student-archive.repository.js';
import { drive } from '../http.mjs';
import { explain } from '../plans.mjs';

const search = 'Сок Ан';

export function reads(call, people, { students, classes }) {
  const parents = people.filter((p) => p.role === 'parent');
  const expected = new Map(
    parents.map((person, i) => [
      person.id,
      i < 20 ? [students[i], students[i + 20]] : [students[i]],
    ]),
  );
  const matches = students
    .filter(
      (s, i) =>
        s.lastName === 'Соколова' && s.name === 'Анна' && (i < 260 || i >= 267),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const byId = (a, b) => a.id.localeCompare(b.id);
  async function children(actor, parent) {
    const path =
      actor === parent ? '/users/me/children' : `/users/${parent.id}/children`;
    const result = await call(actor, 'GET', path);
    assert.deepEqual(result.sort(byId), expected.get(parent.id).toSorted(byId));
  }
  async function profile(parent) {
    const row = await call(parent, 'GET', '/users/me');
    assert.deepEqual(row, {
      id: parent.id,
      email: parent.identifier,
      login: null,
      roles: ['parent'],
      name: 'Анна',
      lastName: parent.lastName,
      middleName: null,
    });
  }
  async function directory(actor) {
    const page = await call(
      actor,
      'GET',
      '/users?search=' +
        encodeURIComponent(search) +
        '&role=student&page=2&limit=10',
    );
    assert.equal(page.total, matches.length);
    assert.equal(page.page, 2);
    assert.equal(page.limit, 10);
    assert.deepEqual(
      page.items.map(({ id }) => id),
      matches.slice(10, 20).map((s) => s.id),
    );
    assert.ok(
      page.items.every(
        (p) =>
          p.lastName === 'Соколова' &&
          p.roles.length === 1 &&
          p.roles[0] === 'student',
      ),
    );
  }
  async function roster(actor, i) {
    const rows = await call(
      actor,
      'GET',
      `/classes/${classes[i]}/students?date=2027-01-15`,
    );
    assert.deepEqual(
      rows.map((r) => r.studentId).sort(),
      students
        .slice(20 * i, 20 * i + 20)
        .map((s) => s.id)
        .sort(),
    );
    assert.ok(
      rows.every((r) => r.startDate === '2026-09-01' && r.endDate === null),
    );
  }
  async function archive(actor) {
    const page = await call(
      actor,
      'GET',
      '/student-archive?status=graduated&page=3',
    );
    assert.equal(page.total, 120);
    assert.equal(page.page, 3);
    assert.equal(page.items.length, 20);
    assert.equal(new Set(page.items.map((r) => r.student.id)).size, 20);
    assert.ok(
      page.items.every(
        (r) =>
          r.status === 'graduated' &&
          r.lastPeriod.classNumber === 7 &&
          r.lastPeriod.yearStatus === 'closed' &&
          r.lastPeriod.withdrawalId === null,
      ),
    );
  }
  async function card(actor) {
    const graduate = students[140];
    const row = await call(actor, 'GET', '/student-archive/' + graduate.id);
    assert.deepEqual(row.student, { ...graduate, login: 'student141' });
    assert.equal(row.status, 'graduated');
    assert.equal(row.parents.length, 1);
    assert.deepEqual(
      row.periods.map((p) => p.classNumber),
      [7, 6, 5, 4, 3, 2],
    );
  }
  async function browse(actor, i, step) {
    if (actor.role === 'parent')
      return (step + i) % 2 ? children(actor, actor) : profile(actor);
    if (actor.role === 'admin') {
      if (step % 2) return directory(actor);
      const page = await call(actor, 'GET', '/users?role=teacher');
      assert.equal(page.total, 20);
      assert.equal(page.items.length, 20);
      assert.ok(page.items.every((p) => p.roles.includes('teacher')));
      return;
    }
    const actions = [
      () => directory(actor),
      () => roster(actor, step % 7),
      () => children(actor, parents[step % parents.length]),
      () => archive(actor),
      () => card(actor),
      async () => {
        const rows = await call(
          actor,
          'GET',
          `/users/${students[0].id}/parents`,
        );
        assert.deepEqual(rows.map((r) => r.email).sort(), [
          'parent141@school.test',
          'parent1@school.test',
        ]);
      },
    ];
    await actions[(step + i) % actions.length]();
  }
  return {
    traffic: (count, ms, paced = true) =>
      drive(people.slice(0, count), ms, paced, browse),
    families: () =>
      Promise.all(
        parents.slice(0, 57).map((parent) => children(parent, parent)),
      ),
    controls: [
      () => profile(parents[0]),
      () => children(parents[0], parents[0]),
      ...Array.from({ length: 6 }, (_, i) => () => browse(people[0], 0, i)),
    ],
  };
}

// Выполняем планы только для двух чтений. Параметры, значения и SQL в отчёт не попадают.
export async function plans(pool) {
  const statements = [];
  const db = drizzle({
    client: pool,
    logger: {
      logQuery(query, params) {
        if (/^select /i.test(query)) statements.push({ query, params });
      },
    },
  });
  await new UsersRepository(db).findUsers(search, 'student', 2, 10);
  await new StudentArchiveRepository(db).findStudents(
    undefined,
    'graduated',
    3,
    20,
  );
  return explain(pool, statements, [
    'usersCount',
    'usersPage',
    'archiveCount',
    'archivePage',
  ]);
}
