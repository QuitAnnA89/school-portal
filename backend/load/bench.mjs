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
import { client, login } from './http.mjs';

export async function runLoad({ output, seed, smoke, mailpitPort }, run) {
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
      execArgv: [],
      env: {
        ...process.env,
        LOAD_DB: url,
        DATABASE_URL: url,
        LOAD_MAILPIT_PORT: mailpitPort ? String(mailpitPort) : '',
      },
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
      people.length,
    );
    const { call, report } = client(origin, people);
    console.log(
      'Готовы',
      people.length,
      'независимых сеансов. PostgreSQL',
      results.pg.version,
    );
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
    let previousEnd;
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
          await wait(50, undefined, { signal: controller.signal }).catch(
            (e) => {
              if (e.name !== 'AbortError') throw e;
            },
          );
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
        gapMs:
          previousEnd === undefined
            ? undefined
            : Math.round(start - previousEnd),
        ...http,
        app,
        pg: { ...pg, samples, locked, maxLocks },
        driverCPU: +((cpu.user + cpu.system) / 1e6 / seconds).toFixed(3),
      };
      previousEnd = start + seconds * 1000;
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

    async function measure(action) {
      results.sql ??= [];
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
    }
    await run({ db, sql, call, measure, people, data, phase, results });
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
}
