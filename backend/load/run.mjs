// Из backend/ после npm run build. Без параметров — полная серия, --smoke — проверка сценариев.
import { runLoad } from './bench.mjs';
import assert from 'node:assert/strict';
import { seed } from './seed.mjs';
import { distribution } from './http.mjs';
import { scenarios } from './scenarios.mjs';
import { plans } from './plans.mjs';

const smoke = process.argv.includes('--smoke');
const peaks = process.argv.includes('--peaks');
const output = peaks
  ? 'dist/slice-2-peaks.json'
  : smoke
    ? 'dist/slice-2-smoke.json'
    : 'dist/slice-2-load.json';
await runLoad(
  { output, seed, smoke },
  async ({ db, sql, call, measure, people, data, phase, results }) => {
    const { traffic, copy, finish, maintenance, profile, calendar } = scenarios(
      call,
      data,
      people,
    );
    await phase('warmup', () => traffic(60, smoke ? 1200 : 8000, true));
    await phase('populate', () =>
      Promise.all([
        traffic(60, smoke ? 400 : 1500, true, true, 2),
        copy(data.current, 'merge'),
      ]),
    );
    if (peaks) {
      for (let i = 1; i <= 3; i++)
        await phase('repeat-10-' + i, () => traffic(10, 10000, false));
      results.calendar = [];
      for (let i = 1; i <= 3; i++) {
        const times = [];
        await phase('calendar-' + i, () => calendar(times));
        assert.equal(times.length, 600);
        results.calendar.push(distribution(times));
      }
    } else {
      if (!smoke) {
        for (const n of [1, 10, 30])
          await phase('ramp-' + n, () => traffic(n, 12000, true));
        for (let i = 1; i <= 3; i++)
          await phase('school-' + i, () => traffic(60, 30000, true));
        for (const n of [10, 30, 60])
          await phase('burst-' + n, () => traffic(n, 10000, false));
        for (let i = 1; i <= 3; i++) {
          await phase('burst-120-' + i, () => traffic(120, 10000, false));
          await phase('recovery-' + i, () => traffic(60, 12000, true));
        }
        await phase('steady', () => traffic(60, 180000, true));
      } else {
        await phase('burst-60', () => traffic(60, 2500, false));
      }
      await phase('edits', () =>
        Promise.all([
          traffic(60, smoke ? 1500 : 18000, true, true, 2),
          maintenance(smoke ? 2 : 30),
        ]),
      );
      await profile(measure);
      results.plans = await plans(db.$client, data);
      await phase('collisions', finish);
      results.finalState = await sql(`select start_year,status,max_class_number,
    (select count(*)::int from classes where academic_year_id=y.id) classes,
    (select count(*)::int from class_subjects s join classes c on c.id=s.class_id where c.academic_year_id=y.id and s.deleted_at is null) subjects,
    (select count(*)::int from bell_schedules b join classes c on c.id=b.class_id where c.academic_year_id=y.id) bells,
    (select count(*)::int from terms where academic_year_id=y.id) terms,
    (select count(*)::int from school_breaks where academic_year_id=y.id) breaks
    from academic_years y where start_year>=2026 order by start_year`);
      assert.deepEqual(results.finalState.map(Object.values), [
        [2026, 'closed', 7, 7, 112, 280, 3, 3],
        [2027, 'current', 8, 8, 112, 35, 3, 3],
        [2028, 'draft', 8, 0, 0, 0, 0, 0],
      ]);
      assert.equal(
        (
          await sql(
            'select count(*)::int n from classes where academic_year_id=$1 and homeroom_teacher_id=$2 and class_number=8',
            [data.draft, data.teacher],
          )
        )[0].n,
        1,
      );
      console.log('Проверено итоговое состояние PostgreSQL.');
    }
  },
);
