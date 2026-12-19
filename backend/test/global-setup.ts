import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { type TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export async function setup(project: TestProject): Promise<void> {
  // Без lower() заглавные буквы должны сортироваться раньше строчных.
  // Меняем только порядок сортировки, сохраняя поддержку кириллицы в lower().
  container = await new PostgreSqlContainer('postgres:18')
    .withEnvironment({ POSTGRES_INITDB_ARGS: '--lc-collate=C' })
    .start();
  const url = container.getConnectionUri();

  const db = drizzle(url);
  try {
    await migrate(db, { migrationsFolder: './drizzle' });
  } finally {
    await db.$client.end();
  }

  project.provide('databaseUrl', url);
}

export async function teardown(): Promise<void> {
  if (container !== undefined) {
    await container.stop();
  }
}
