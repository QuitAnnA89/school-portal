import type { Database } from '@/infrastructure/db/index.js';
import { sql, type SQL } from 'drizzle-orm';
import type { Response, Test } from 'supertest';
import { expect, vi } from 'vitest';

export async function runWithLock(db: Database, lock: SQL, requests: Test[]) {
  let completed = Promise.resolve<PromiseSettledResult<Response>[]>([]);
  try {
    await db.transaction(async (tx) => {
      await tx.execute(lock);
      completed = Promise.allSettled(
        requests.map((req) =>
          req.timeout({ deadline: 6000 }).expect('Content-Type', /json/),
        ),
      );
      // Отпускаем блокировку, когда каждый запрос действительно ждёт её в БД.
      await vi.waitFor(
        async () => {
          const { rows } = await tx.execute(sql`
            SELECT DISTINCT pid FROM pg_locks
            WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
          `);
          expect(rows).toHaveLength(requests.length);
        },
        { timeout: 3000 },
      );
    });
  } finally {
    // Даже при откате транзакции запросы должны завершиться до очистки данных.
    await completed;
  }

  return (await completed).map((result) => {
    if (result.status === 'rejected') {
      const error: unknown = result.reason;
      throw error;
    }
    return result.value;
  });
}
