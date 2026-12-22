import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import {
  drizzle,
  type NodePgDatabase,
  type NodePgTransaction,
} from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export const DB = Symbol('DB');
export type Database = NodePgDatabase<typeof schema> & { $client: Pool };
export type Transaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

@Global()
@Module({
  providers: [
    {
      provide: DB,
      useFactory: (): Database => {
        const url = process.env.DATABASE_URL;
        if (!url) {
          throw new Error('DATABASE_URL не задан в .env');
        }
        const pool = new Pool({
          connectionString: url,
          connectionTimeoutMillis: 5000,
        });
        const logger = new Logger(DbModule.name);
        pool.on('error', (error) => {
          logger.error(
            `Postgres: оборвалось простаивающее соединение: ${error.stack}`,
          );
        });
        return drizzle({ client: pool, schema });
      },
    },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Database) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.$client.end();
  }
}
