import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { AppModule } from '../../dist/index.js';

function sliceRoutes() {
  const pending = new Set([
    'PasswordsController',
    'EmailVerificationController',
    'EmailJobsController',
  ]);
  const routes = new Set();
  for (const module of Reflect.getMetadata(
    MODULE_METADATA.IMPORTS,
    AppModule,
  )) {
    for (const controller of Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      module,
    ) ?? []) {
      if (!pending.delete(controller.name)) continue;
      const base = Reflect.getMetadata(PATH_METADATA, controller);
      for (const key of Object.getOwnPropertyNames(controller.prototype)) {
        const fn = controller.prototype[key];
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn)];
        if (!method) continue;
        const path = Reflect.getMetadata(PATH_METADATA, fn);
        const route = [base, path].filter((value) => value !== '/').join('/');
        routes.add(method + ' /' + route);
      }
    }
  }
  assert.equal(pending.size, 0);
  return routes;
}

const expected = sliceRoutes();
const writeStatuses = {
  credentials: { 200: 90, 204: 10, 401: 40, 403: 3 },
  requests: { 200: 57, 202: 24, 409: 1 },
  redemption: { 200: 82, 204: 20, 400: 2, 401: 25 },
};
const sum = (obj) => Object.values(obj).reduce((a, b) => a + b, 0);
const runs = {};
const totals = { measured: 0, slice: 0, warmup: 0, routes: {}, statuses: {} };
for (const label of ['1', '2', '3', 'steady']) {
  const run = JSON.parse(
    readFileSync('dist/slice-4-' + label + '.json', 'utf8'),
  );
  runs[label] = run;
  assert.ok(run.end && !run.smoke && run.revision);
  for (const key of [
    'revision',
    'node',
    'pg',
    'initialState',
    'cpu',
    'logical',
    'memory',
  ])
    assert.deepEqual(run[key], runs[1][key]);
  const steady = label === 'steady';
  assert.deepEqual(
    run.phases.map((p) => p.name),
    steady
      ? ['warmup', 'steady']
      : [
          'warmup',
          'ramp-10',
          'ramp-30',
          'school',
          'burst',
          'recovery',
          'credentials',
          'requests',
          'redemption',
        ],
  );
  const seen = new Set();
  for (const phase of run.phases) {
    assert.ok(phase.n > 0);
    assert.deepEqual(
      phase.statuses,
      writeStatuses[phase.name] ?? { 200: phase.n },
    );
    assert.equal(sum(phase.statuses), phase.n);
    assert.equal(sum(phase.roles), phase.n);
    assert.equal(sum(Object.values(phase.routes).map((row) => row.n)), phase.n);
    if (phase.name === 'warmup') {
      totals.warmup += phase.n;
      continue;
    }
    totals.measured += phase.n;
    for (const [status, n] of Object.entries(phase.statuses))
      totals.statuses[status] = (totals.statuses[status] ?? 0) + n;
    for (const [route, stats] of Object.entries(phase.routes)) {
      if (expected.has(route)) {
        seen.add(route);
        totals.slice += stats.n;
      } else assert.ok(['GET /users/me', 'POST /auth/login'].includes(route));
      totals.routes[route] = (totals.routes[route] ?? 0) + stats.n;
      if (stats.byStatus)
        assert.equal(
          sum(Object.values(stats.byStatus).map((row) => row.n)),
          stats.n,
        );
    }
  }
  if (steady) {
    const phase = run.phases[1];
    assert.equal(sum(phase.minutes.map((row) => row.n)), phase.n);
    assert.ok(phase.seconds >= 180);
  } else {
    assert.deepEqual(seen, expected);
    assert.ok(run.finalState && run.deliveryMs);
    assert.deepEqual(run.finalState, runs[1].finalState);
  }
}
assert.equal(sum(totals.routes), totals.measured);
assert.equal(sum(totals.statuses), totals.measured);
const output = JSON.stringify({ totals, runs }, null, 2) + '\n';
const sensitive =
  /postgres(ql)?:\/\/|@school\.test|bearer |[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[\w-]{43}/i;
assert.ok(
  !sensitive.test(output),
  'В отчёте найдены данные, которые нельзя публиковать',
);
writeFileSync('dist/slice-4-load-results.json', output);
console.log({ ...totals, sliceRoutes: expected.size });
