// Из backend/ после npm run build. Без параметров — полная серия, --smoke — проверка сценариев.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { seed } from './seed.mjs';
import { client, login, distribution } from './http.mjs';
import { scenarios } from './scenarios.mjs';
import { plans } from './plans.mjs';

const smoke = process.argv.includes('--smoke');
const peaks = process.argv.includes('--peaks');
const output = peaks
  ? 'dist/slice-2-peaks.json'
  : smoke
    ? 'dist/slice-2-smoke.json'
    : 'dist/slice-2-load.json';
const results = {
  start: new Date(),
  revision: execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
  }).trim(),
  node: process.version,
  cpu: cpus()[0].model,
  logical: cpus().length,
  memory: totalmem(),
  smoke,
  phases: [],
};

const container = await new PostgreSqlContainer('postgres:18')
  .withCommand([
    'postgres',
    '-c',
    'shared_preload_libraries=pg_stat_statements',
  ])
  .start();
const url = container.getConnectionUri();
const db = drizzle(url);
let server, monitor;
try {
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.$client.query('create extension pg_stat_statements');
  const { password, people, data } = await seed(db);
  monitor = await db.$client.connect();
  const sql = async (statement, args) =>
    (await monitor.query(statement, args)).rows;
  await sql("set pg_stat_statements.track = 'none'");
  results.pg = (
    await sql(
      "select current_setting('server_version') version,current_setting('shared_buffers') buffers,current_setting('max_connections') connections",
    )
  )[0];
  server = fork(new URL('./server.mjs', import.meta.url), [], {
    env: { ...process.env, LOAD_DB: url },
  });
  const message = async (command) => {
    const incoming = once(server, 'message', {
      signal: AbortSignal.timeout(30000),
    });
    if (command) server.send(command);
    return (await incoming)[0];
  };
  const origin = await message();
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await login(origin, people, password);
  assert.equal(
    (
      await sql('select count(*)::int n from sessions where expires_at>now()')
    )[0].n,
    120,
  );
  const { call, report } = client(origin, people);
  const { traffic, copy, finish, maintenance, profile, calendar } = scenarios(
    call,
    data,
    people,
  );
  console.log('Готовы 120 независимых сеансов. PostgreSQL', results.pg.version);

  async function usage() {
    const { output } = await container.exec([
      'cat',
      '/sys/fs/cgroup/cpu.stat',
      '/sys/fs/cgroup/memory.current',
    ]);
    return {
      cpu: Number(output.match(/usage_usec (\d+)/)[1]),
      bytes: Number(output.trim().split('\n').at(-1)),
      time: performance.now(),
    };
  }
  async function phase(name, action) {
    const initial = await usage();
    await sql('select pg_stat_statements_reset()');
    let samples = 0,
      locked = 0,
      maxLocks = 0;
    const controller = new AbortController();
    const watch = (async () => {
      while (!controller.signal.aborted) {
        const [{ locks }] = await sql(
          "select count(*)::int as locks from pg_stat_activity where datname=current_database() and wait_event_type='Lock'",
        );
        samples++;
        if (locks) locked++;
        maxLocks = Math.max(maxLocks, locks);
        await wait(50, undefined, { signal: controller.signal }).catch((e) => {
          if (e.name !== 'AbortError') throw e;
        });
      }
    })();
    await message('start');
    const before = process.cpuUsage();
    const start = performance.now();
    let seconds;
    try {
      await action();
      seconds = (performance.now() - start) / 1000;
    } finally {
      controller.abort();
      await watch;
    }
    const cpu = process.cpuUsage(before);
    const app = await message('stop');
    const [pg] =
      await sql(`select sum(calls)::int as calls,sum(rows)::int as rows,
      round(sum(total_exec_time)::numeric,2)::float8 as execution_ms,
      sum(shared_blks_hit)::int hits,sum(shared_blks_read)::int reads,
      sum(temp_blks_written)::int temp_writes
      from pg_stat_statements where dbid=(select oid from pg_database where datname=current_database())`);
    const last = await usage();
    pg.cores = +(
      (last.cpu - initial.cpu) /
      1000 /
      (last.time - initial.time)
    ).toFixed(3);
    pg.bytes = last.bytes;
    const http = report(seconds, start);
    const item = {
      name,
      ...http,
      app,
      pg: { ...pg, samples, locked, maxLocks },
      driverCPU: +((cpu.user + cpu.system) / 1e6 / seconds).toFixed(3),
    };
    results.phases.push(item);
    writeFileSync(output, JSON.stringify(results, null, 2) + '\n');
    console.log(
      name,
      http.n,
      'HTTP',
      http.rps,
      'RPS | p50/95/99',
      http.p50,
      http.p95,
      http.p99,
      'ms | max queue',
      app.maxQueue,
      '| locks',
      locked,
      '| SQL',
      pg.calls,
    );
  }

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
    results.sql = [];
    await profile(async (action) => {
      await sql('select pg_stat_statements_reset()');
      await action();
      const [stats] = await sql(
        'select sum(calls)::int calls,sum(rows)::int rows from pg_stat_statements',
      );
      const { routes, roles } = report(1);
      results.sql.push({
        routes: Object.keys(routes),
        role: Object.keys(roles)[0],
        ...stats,
      });
    });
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
  results.end = new Date();
  writeFileSync(output, JSON.stringify(results, null, 2) + '\n');
  console.log('Результаты', output);
} finally {
  if (server?.connected) {
    const exit = once(server, 'exit');
    server.send('close');
    await exit;
  }
  monitor?.release();
  await db.$client.end();
  await container.stop();
}
