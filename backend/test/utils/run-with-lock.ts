import type { Database, Transaction } from '@/infrastructure/db/index.js';
import { academic_years, users } from '@/infrastructure/db/schema/index.js';
import { eq, inArray, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Test } from 'supertest';
import { vi } from 'vitest';

type AcquireLock = (tx: Transaction) => PromiseLike<unknown>;

export function lockTable(table: PgTable): AcquireLock {
  return (tx) => tx.execute(sql`LOCK TABLE ${table} IN EXCLUSIVE MODE`);
}

export function lockAcademicYear(id: number): AcquireLock {
  return (tx) =>
    tx
      .select({ id: academic_years.id })
      .from(academic_years)
      .where(eq(academic_years.id, id))
      .for('update');
}

export function lockUsers(...ids: string[]): AcquireLock {
  return (tx) =>
    tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, ids))
      .orderBy(users.id)
      .for('update');
}

export function runWithLock(db: Database, lock: AcquireLock, requests: Test[]) {
  return runOperationsWithLock(
    db,
    lock,
    requests.map(
      (request) => () =>
        request.expect('Content-Type', /json/).timeout({ deadline: 6000 }),
    ),
  );
}

export function runInLockQueue(
  db: Database,
  lock: AcquireLock,
  requests: Test[],
) {
  return runLockedRequests(
    db,
    lock,
    requests.map((request) => [() => request.timeout({ deadline: 6000 })]),
  );
}

export function runOperationsWithLock<T>(
  db: Database,
  lock: AcquireLock,
  operations: (() => PromiseLike<T>)[],
) {
  return runLockedRequests(db, lock, [operations]);
}

async function runLockedRequests<T>(
  db: Database,
  lock: AcquireLock,
  batches: (() => PromiseLike<T>)[][],
) {
  const pending: Promise<PromiseSettledResult<T>[]>[] = [];
  let results: PromiseSettledResult<T>[];
  let waiters = 0;
  try {
    await db.transaction(async (tx) => {
      await lock(tx);
      for (const batch of batches) {
        pending.push(
          Promise.allSettled(
            batch.map((operation) => Promise.resolve().then(operation)),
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
