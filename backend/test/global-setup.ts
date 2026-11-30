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

let container: StartedPostgreSqlContainer;

export async function setup(project: TestProject): Promise<void> {
  container = await new PostgreSqlContainer('postgres:18').start();
  const url = container.getConnectionUri();

  const db = drizzle(url);
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.$client.end();

  project.provide('databaseUrl', url);
}

export async function teardown(): Promise<void> {
  await container.stop();
}
