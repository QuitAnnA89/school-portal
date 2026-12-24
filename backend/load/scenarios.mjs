import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { runWrites } from './writes.mjs';

const selection = (sourceYearId, mode) => ({
  sourceYearId,
  mode,
  classNumbers: [1, 2, 3, 4, 5, 6, 7],
  classes: true,
  subjects: true,
  teachers: true,
  terms: true,
  schoolBreaks: true,
  bellTimes: true,
});

export function scenarios(call, data, people) {
  const { current, draft, archive, teacher, classes } = data;
  const year = `?academicYearId=${current}`;
  const copyPath = `/academic-years/${draft}/copy`;
  const preview = async (source, mode) => {
    const plan = await call(
      'deputy',
      'POST',
      copyPath + '/preview',
      selection(source, mode),
      200,
      'preview-' + mode,
    );
    assert.equal(plan.sourceYearId, source);
    assert.equal(plan.targetYearId, draft);
    assert.equal(plan.mode, mode);
    assert.match(plan.previewToken, /^[a-f0-9]{64}$/);
    assert.deepEqual(plan.changes.conflicts, []);
    return plan;
  };
  async function copy(source, mode) {
    const plan = await preview(source, mode);
    assert.equal(plan.changes.classes.length, mode === 'merge' ? 7 : 0);
    assert.equal(plan.changes.subjects.length, 112);
    assert.equal(plan.changes.bellTimes.length, 35);
    const applied = await call(
      'deputy',
      'POST',
      copyPath,
      {
        ...selection(source, mode),
        previewToken: plan.previewToken,
      },
      200,
      'copy-' + mode,
    );
    assert.deepEqual(applied, plan);
  }

  function actions(index, step, light) {
    const person = people[index];
    const { role } = person;
    const management = role === 'director' || role === 'deputy';
    const get = (path) => call(person, 'GET', path);
    const common = [
      async () => {
        const result = await get('/academic-years');
        assert.equal(result.current.id, current);
        assert.equal(result.draft?.id, management ? draft : undefined);
      },
      async () => {
        const rows = await get('/terms' + year);
        assert.equal(rows.length, 3);
        assert.ok(
          rows.every(
            (r, i) => r.number === i + 1 && r.academicYearId === current,
          ),
        );
      },
      async () => {
        const rows = await get('/school-breaks' + year);
        assert.ok(
          rows.length >= 3 &&
            rows.length <= 4 &&
            rows.every((r) => r.academicYearId === current),
        );
      },
    ];
    if (role !== 'parent' && role !== 'student')
      common.push(
        async () => {
          const rows = await get('/classes' + year);
          assert.deepEqual(
            rows.map((c) => c.id),
            classes,
          );
        },
        async () => {
          const rows = await get('/subjects');
          assert.ok(
            rows.length >= 17 &&
              rows.some((r) => r.id === 1 && r.name === 'Русский язык'),
          );
        },
        async () => {
          const id = classes[(index + step) % classes.length];
          const rows = await get(`/classes/${id}/subjects`);
          assert.ok(
            [16, 17].includes(rows.length) &&
              rows.every((r) => r.classId === id && r.subject.id > 0),
          );
        },
        async () => {
          const rows = await get('/grade-types?subjectId=1');
          assert.equal(rows.length, 6);
          assert.ok(rows.every((r) => typeof r.isPaired === 'boolean'));
        },
      );
    if (role === 'teacher')
      common.push(async () => {
        const row = await get('/teacher-working-days/me');
        assert.equal(row.teacherId, person.id);
        assert.ok(row.weekdays.length >= 3);
      });
    if (management)
      common.push(
        async () =>
          assert.deepEqual(
            (await get('/academic-years/archive')).map((r) => r.startYear),
            [2025, 2024, 2023, 2022, 2021, 2020],
          ),
        async () =>
          assert.equal((await get('/teacher-working-days')).length, 20),
      );
    if (!light && role === 'director')
      common.push(async () => {
        const weekdays = ['monday', 'wednesday', 'friday'];
        if (step % 20 < 10) weekdays.push('tuesday');
        const saved = await call(
          person,
          'PUT',
          `/teacher-working-days/${teacher}`,
          { weekdays },
        );
        assert.equal(saved.teacherId, teacher);
        assert.deepEqual(saved.weekdays.toSorted(), weekdays.toSorted());
      });
    if (!light && role === 'deputy')
      common.push(
        async () => {
          const rows = await get('/bell-times' + year + '&date=2026-09-10');
          assert.equal(rows.length, 7);
          assert.ok(
            rows.every(
              (r) => r.weekday === 'thursday' && r.blocks.length === 13,
            ),
          );
        },
        async () => {
          const rows = await get('/bell-times' + year);
          assert.equal(rows.length, 280);
          assert.ok(rows.every((r) => r.blocks.length === 13));
        },
        () => preview(archive, 'merge'),
        () => preview(archive, 'replace'),
      );
    return common;
  }

  async function browse(index, step, light) {
    const list = actions(index, step, light);
    await list[(step + index) % list.length]();
  }

  // Каждый пользователь сначала узнаёт год, затем одновременно запрашивает триместры и каникулы.
  async function calendar(times) {
    for (let wave = 0; wave < 10; wave++) {
      if (wave) await wait(500);
      const start = performance.now();
      await Promise.all(
        people.slice(0, 60).map(async (_, index) => {
          const [years, terms, breaks] = actions(index, 0, true);
          await years();
          await Promise.all([terms(), breaks()]);
          times.push(performance.now() - start);
        }),
      );
    }
  }

  async function traffic(count, duration, paced, light = false, skip = 0) {
    const end = performance.now() + duration;
    await Promise.all(
      people.slice(skip, count).map(async (_, i) => {
        const index = i + skip;
        let state = 12345 + index * 7919;
        const pause = () => {
          state = (1664525 * state + 1013904223) >>> 0;
          return state / 2 ** 32;
        };
        if (paced) await wait(pause() * 600);
        for (let step = 0; performance.now() < end; step++) {
          await browse(index, step, light);
          if (paced)
            await wait(
              Math.max(
                0,
                Math.min(end - performance.now(), 400 + pause() * 800),
              ),
            );
        }
      }),
    );
  }

  // Повторные запросы с одного экрана должны дать один успех и точные бизнес-ошибки остальным.
  async function collision(path, body, ok, message) {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        call(i % 2 ? 'deputy' : 'director', 'POST', path, body, [ok, 409]),
      ),
    );
    const failures = results.filter((r) => r.statusCode === 409);
    assert.equal(failures.length, 11);
    for (const r of failures)
      assert.deepEqual(r, { statusCode: 409, message, error: 'Conflict' });
    return results.find((r) => !r.statusCode);
  }
  async function finish() {
    const updated = await call(
      'director',
      'PATCH',
      `/academic-years/${draft}/max-class-number`,
      { maxClassNumber: 8 },
    );
    assert.equal(updated.maxClassNumber, 8);
    const created = await collision(
      '/classes',
      { academicYearId: draft, classNumber: 8 },
      201,
      'Класс с таким номером в этом учебном году уже есть',
    );
    assert.equal(created.classNumber, 8);
    const assigned = await call(
      'deputy',
      'PATCH',
      `/classes/${created.id}/homeroom-teacher`,
      { homeroomTeacherId: teacher },
    );
    assert.equal(assigned.homeroomTeacher.id, teacher);
    const plan = await call(
      'director',
      'POST',
      '/academic-years/start-next/preview',
      { currentYearId: current },
    );
    assert.equal(plan.draftYearId, draft);
    assert.deepEqual(plan.unassigned, []);
    assert.equal(plan.classes.length, 8);
    assert.ok(plan.classes.every((row) => row.studentCount === 0));
    const result = await collision(
      '/academic-years/start-next',
      {
        currentYearId: current,
        previewToken: plan.previewToken,
        confirmedEmptyClassIds: plan.classes.map((row) => row.id),
      },
      200,
      'Указанный учебный год больше не текущий',
    );
    assert.equal(result.current.id, draft);
    assert.equal(result.draft.startYear, 2028);
    assert.equal(result.draft.maxClassNumber, 8);
  }

  let previousId;
  async function maintenance(n) {
    for (let i = 1; i <= n; i++) {
      previousId = await runWrites(call, data, i, previousId);
      await copy(i % 2 ? archive : current, 'replace');
      await wait(150);
    }
  }
  async function profile(measure) {
    for (const [index, count] of [
      [0, 13],
      [1, 10],
      [3, 8],
      [4, 3],
    ]) {
      for (let step = 0; step < count; step++)
        await measure(() => browse(index, step, false));
    }
    await measure(() => copy(archive, 'replace'));
    await measure(() => copy(current, 'replace'));
  }
  return { traffic, copy, finish, maintenance, profile, calendar };
}
