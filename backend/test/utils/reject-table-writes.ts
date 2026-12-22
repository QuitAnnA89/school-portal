import type { Database } from '@/infrastructure/db/index.js';
import { sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { onTestFinished } from 'vitest';

export async function rejectTableWrites(
  db: Database,
  table: PgTable,
  constraintName: string,
  rejectIf = sql`true`,
) {
  const constraint = sql.identifier(constraintName);
  // В определении CHECK PostgreSQL не принимает параметры запроса.
  await db.execute(
    sql`
      ALTER TABLE ${table} ADD CONSTRAINT ${constraint}
      CHECK (NOT (${rejectIf})) NOT VALID
    `.inlineParams(),
  );
  onTestFinished(async () => {
    await db.execute(sql`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
  });
}
