import assert from 'node:assert/strict';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BellTimesRepository } from '../dist/features/bell-times/index.js';
import { AcademicYearCopyRepository } from '../dist/features/academic-year-copy/index.js';

// Повторяем только SELECT из чтения репозиториев после измерений, вне HTTP и без блокировок.
export async function plans(pool, { current, archive, draft }) {
  const statements = [];
  const db = drizzle({
    client: pool,
    logger: {
      logQuery(query, params) {
        if (/^select /i.test(query) && query.includes('"bell_blocks"'))
          statements.push({ query, params });
      },
    },
  });
  const bells = new BellTimesRepository(db);
  await bells.findSchedulesForDate(current, '2026-09-10', 'thursday');
  await bells.findSchedules(current);
  await new AcademicYearCopyRepository(db).findSnapshot(draft, {
    sourceYearId: archive,
    classes: true,
    classNumbers: [1, 2, 3, 4, 5, 6, 7],
    bellTimes: true,
  });
  return explain(pool, statements, ['day', 'history', 'copy']);
}

export async function explain(pool, statements, names) {
  const result = {};
  assert.equal(statements.length, names.length);
  for (const [index, { query, params }] of statements.entries()) {
    const response = await pool.query(
      'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + query,
      params,
    );
    const plan = response.rows[0]['QUERY PLAN'][0];
    const nodes = [];
    function visit(node) {
      nodes.push({
        operation: node['Node Type'],
        table: node['Relation Name'],
        index: node['Index Name'],
        estimate: node['Plan Rows'],
        actual: node['Actual Rows'],
        loops: node['Actual Loops'],
        filtered: node['Rows Removed by Filter'],
        hits: node['Shared Hit Blocks'],
        reads: node['Shared Read Blocks'],
      });
      node.Plans?.forEach(visit);
    }
    visit(plan.Plan);
    result[names[index]] = { executionMs: plan['Execution Time'], nodes };
  }
  return result;
}
