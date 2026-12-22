import type { Database, Transaction } from '@/infrastructure/db/index.js';
import { sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Response, Test } from 'supertest';
import { vi } from 'vitest';

type AcquireLock = (tx: Transaction) => PromiseLike<unknown>;

export function lockTable(table: PgTable): AcquireLock {
  return (tx) => tx.execute(sql`LOCK TABLE ${table} IN EXCLUSIVE MODE`);
}

export function runWithLock(db: Database, lock: AcquireLock, requests: Test[]) {
  return runLockedRequests(db, lock, [
    requests.map((request) => request.expect('Content-Type', /json/)),
  ]);
}

export function runInLockQueue(
  db: Database,
  lock: AcquireLock,
  requests: Test[],
) {
  return runLockedRequests(
    db,
    lock,
    requests.map((request) => [request]),
  );
}

async function runLockedRequests(
  db: Database,
  lock: AcquireLock,
  batches: Test[][],
) {
  const pending: Promise<PromiseSettledResult<Response>[]>[] = [];
  let results: PromiseSettledResult<Response>[];
  let waiters = 0;
  try {
    await db.transaction(async (tx) => {
      await lock(tx);
      for (const batch of batches) {
        pending.push(
          Promise.allSettled(
            batch.map((request) => request.timeout({ deadline: 6000 })),
          ),
        );
        waiters += batch.length;
        await waitForBlockedRequests(tx, waiters);
      }
    });
  } finally {
    // Даже при откате транзакции запросы должны завершиться до очистки данных.
    results = (await Promise.all(pending)).flat();
  }

  return results.map((result) => {
    if (result.status === 'rejected') {
      const error: unknown = result.reason;
      throw error;
    }
    return result.value;
  });
}

async function waitForBlockedRequests(tx: Transaction, expected: number) {
  await vi.waitFor(
    async () => {
      // В очереди за строкой следующий запрос может ждать через предыдущего.
      const { rows } = await tx.execute(sql`
        WITH RECURSIVE blocked_by AS MATERIALIZED (
          SELECT DISTINCT pid, unnest(pg_blocking_pids(pid)) AS blocker
          FROM pg_locks WHERE NOT granted
        ), waiters(pid) AS (
          SELECT pid FROM blocked_by WHERE blocker = pg_backend_pid()
          UNION
          SELECT blocked_by.pid FROM blocked_by
          JOIN waiters ON blocked_by.blocker = waiters.pid
        )
        SELECT pid FROM waiters
      `);
      if (rows.length !== expected) {
        throw new Error(
          `Блокировку ждут ${rows.length} из ${expected} запросов`,
        );
      }
    },
    { timeout: 3000 },
  );
}
