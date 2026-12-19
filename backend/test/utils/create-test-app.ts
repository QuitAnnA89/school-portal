import { AppModule } from '@/app.module.js';
import { setupApp } from '@/app.setup.js';
import { type INestApplication, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type App } from 'supertest/types.js';
import { inject } from 'vitest';

export async function createTestApp(
  controllers: Type[] = [],
): Promise<INestApplication<App>> {
  process.env.DATABASE_URL = inject('databaseUrl');
  process.env.JWT_SECRET = 'test-secret';
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers,
  }).compile();
  const app = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();

  return app;
}
