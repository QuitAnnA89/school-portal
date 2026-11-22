import { defineConfig } from 'drizzle-kit';

process.loadEnvFile('../.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/infrastructure/db/schema',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
