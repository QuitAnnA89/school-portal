import { Global, Module } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export const DB = Symbol('DB');
export type Database = NodePgDatabase<typeof schema>;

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
        const pool = new Pool({ connectionString: url });
        return drizzle({ client: pool, schema });
      },
    },
  ],
  exports: [DB],
})
export class DbModule {}
