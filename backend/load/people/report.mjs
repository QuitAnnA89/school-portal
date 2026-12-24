// Проверяем завершённые прогоны, затем объединяем их без прогрева в итоговых счётчиках.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { RequestMethod } from '@nestjs/common';
import {
  PATH_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
} from '@nestjs/common/constants.js';
import { AppModule } from '../../dist/index.js';

function peopleRoutes() {
  const sections = new Set([
    'users',
    'deputies',
    'administrators',
    'staff-dismissals',
    'account-blocks',
    'classes/:classId/students',
    'student-withdrawals',
    'student-archive',
    'academic-years',
  ]);
  const routes = new Set();
  const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
  const controllers = imports.flatMap(
    (module) => Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) ?? [],
  );
  for (const controller of controllers) {
    const base = Reflect.getMetadata(PATH_METADATA, controller);
    if (!sections.has(base)) continue;
    const prototype = controller.prototype;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      const method =
        RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
      if (!method) continue;
      const path = Reflect.getMetadata(PATH_METADATA, handler);
      if (base === 'academic-years' && !path.startsWith('start-next')) continue;
      const route = ('/' + base + (path === '/' ? '' : '/' + path)).replace(
        /:\w+/g,
        ':id',
      );
      routes.add(method + ' ' + route);
    }
  }
  return routes;
}
const expected = peopleRoutes();
const runs = {};
const statuses = {};
const routes = {};
let measured = 0;
const sum = (items) => Object.values(items).reduce((a, b) => a + b, 0);
for (const label of ['1', '2', '3', 'steady']) {
  const run = JSON.parse(readFileSync(`dist/slice-3-${label}.json`, 'utf8'));
  assert.ok(run.end && !run.smoke && run.revision && run.node);
  runs[label] = run;
  for (const key of [
    'revision',
    'node',
    'pg',
    'initialState',
    'cpu',
    'logical',
    'memory',
  ])
    assert.deepEqual(run[key], runs['1'][key]);
  const seen = new Set();
  for (const phase of run.phases) {
    assert.equal(sum(phase.statuses), phase.n);
    assert.equal(sum(phase.roles), phase.n);
    assert.equal(sum(Object.values(phase.routes).map((row) => row.n)), phase.n);
    if (phase.name === 'warmup') continue;
    measured += phase.n;
    for (const [status, n] of Object.entries(phase.statuses))
      statuses[status] = (statuses[status] ?? 0) + n;
    for (const [route, row] of Object.entries(phase.routes)) {
      seen.add(route);
      routes[route] = (routes[route] ?? 0) + row.n;
      if (row.byStatus)
        assert.equal(
          sum(Object.values(row.byStatus).map((stat) => stat.n)),
          row.n,
        );
    }
  }
  if (label === 'steady') {
    assert.deepEqual(
      run.phases.map((p) => p.name),
      ['warmup', 'steady'],
    );
    assert.equal(
      sum(run.phases[1].minutes.map((row) => row.n)),
      run.phases[1].n,
    );
  } else {
    assert.ok(run.finalState);
    assert.deepEqual(run.finalState, runs['1'].finalState);
    assert.deepEqual(seen, expected);
    assert.deepEqual(
      run.phases.map((p) => p.name),
      [
        'warmup',
        'ramp-10',
        'ramp-30',
        'school',
        'burst',
        'recovery',
        'intake',
        'enrollment',
        'staff',
        'year',
      ],
    );
  }
}
assert.equal(sum(routes), measured);
assert.equal(sum(statuses), measured);
assert.deepEqual(Object.keys(statuses), [
  '200',
  '201',
  '204',
  '401',
  '403',
  '409',
]);
assert.deepEqual([statuses[401], statuses[403], statuses[409]], [3, 6, 45]);
const people = measured - routes['GET /users/me'];
const totals = { measured, people, statuses, routes };
const result = JSON.stringify({ totals, runs }, null, 2) + '\n';
assert.doesNotMatch(
  result,
  /postgres(ql)?:\/\/|@school\.test|bearer |[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i,
);
writeFileSync('dist/slice-3-load-results.json', result);
console.log({ measured, people, statuses, peopleRoutes: expected.size - 1 });
