import { AcademicYearsModule } from '@/features/academic-years/academic-years.module.js';
import { AcademicYearsRepository } from '@/features/academic-years/academic-years.repository.js';
import { DbModule } from '@/infrastructure/db/db.module.js';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
@Module({
  imports: [DbModule, AcademicYearsModule],
})
export class CreateAcademicYearsModule {}

process.loadEnvFile('../.env');
const app = await NestFactory.createApplicationContext(
  CreateAcademicYearsModule,
  {
    logger: ['error', 'warn'],
  },
);
try {
  const academicYearsRepository = app.get(AcademicYearsRepository);
  const now = new Date();
  const startYear =
    now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;

  const existing = await academicYearsRepository.findCurrentYear();
  if (existing !== undefined) {
    throw new Error(
      `Учебные годы уже созданы: текущий начался в ${existing.start_year}.`,
    );
  }

  const [current, draft] =
    await academicYearsRepository.createCurrentAndDraftYears(startYear);

  console.log(
    `Созданы учебные годы: ${current.start_year}/${draft.start_year % 100} (текущий), ${draft.start_year}/${(draft.start_year + 1) % 100} (черновик)`,
  );
} finally {
  await app.close();
}
