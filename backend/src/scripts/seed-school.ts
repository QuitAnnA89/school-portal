import { DbModule } from '@/infrastructure/db/index.js';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SchoolSeedRepository } from './school/index.js';

@Module({
  imports: [DbModule],
  providers: [SchoolSeedRepository],
})
class SeedSchoolModule {}

if (!process.env.DATABASE_URL) {
  process.loadEnvFile('../.env');
}
const app = await NestFactory.createApplicationContext(SeedSchoolModule, {
  logger: ['error', 'warn'],
});
try {
  const result = await app.get(SchoolSeedRepository).seed();
  console.log(
    result === 'seeded'
      ? 'Предметы школы, типы работ и начальные привязки загружены.'
      : 'Типы работ уже загружены. Предметы и привязки оставлены без изменений.',
  );
} finally {
  await app.close();
}
