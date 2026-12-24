// Из backend: npm run build, затем node load/people/run.mjs [--smoke | --steady].
import { runLoad } from '../bench.mjs';
import { seed } from './seed.mjs';
import { plans, reads } from './reads.mjs';
import { intake, enroll } from './students.mjs';
import { preview, promote } from './year.mjs';
import { staff } from './staff.mjs';

const smoke = process.argv.includes('--smoke');
const steady = process.argv.includes('--steady');
const runs = smoke ? ['smoke'] : steady ? ['steady'] : ['1', '2', '3'];
for (const run of runs) {
  const output = `dist/slice-3-${run}.json`;
  await runLoad(
    { seed, smoke, output },
    async ({ db, call, sql, people, data, phase, results, measure }) => {
      results.initialState = { ...data.size, logins: people.length };
      const { traffic, families, controls } = reads(call, people, data);
      await phase('warmup', () => traffic(60, smoke ? 1200 : 8000));
      if (steady) {
        await phase('steady', () => traffic(60, 180000));
        return;
      }
      if (!smoke) {
        for (const count of [10, 30])
          await phase('ramp-' + count, () => traffic(count, 8000));
        await phase('school', () => traffic(60, 30000));
      }
      await phase('burst', () => traffic(120, smoke ? 1500 : 10000, false));
      await phase('recovery', () => traffic(60, smoke ? 1200 : 12000));
      for (const action of controls) await measure(action);
      if (run === '1' || smoke) results.plans = await plans(db.$client);

      // Для каждой операции запускаем волну одновременного открытия «Моих детей».
      await phase('intake', () =>
        Promise.all([families(), intake(call, data, sql)]),
      );
      let before;
      await phase('enrollment', async () => {
        before = await preview(call, data, false);
        await Promise.all([families(), enroll(call, data, sql)]);
      });
      await phase('staff', () =>
        Promise.all([families(), staff(call, people, sql)]),
      );
      await phase('year', async () => {
        const [, state] = await Promise.all([
          families(),
          promote(call, data, sql, before),
        ]);
        results.finalState = state;
      });
    },
  );
}
