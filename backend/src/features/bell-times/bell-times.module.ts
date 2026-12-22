import { AcademicYearsModule } from '@/features/academic-years/index.js';
import { SchoolBreaksModule } from '@/features/school-breaks/index.js';
import { Module } from '@nestjs/common';
import { BellTimesController } from './bell-times.controller.js';
import { BellTimesRepository } from './bell-times.repository.js';
import { BellTimesService } from './bell-times.service.js';

@Module({
  imports: [AcademicYearsModule, SchoolBreaksModule],
  providers: [BellTimesService, BellTimesRepository],
  controllers: [BellTimesController],
  exports: [BellTimesService],
})
export class BellTimesModule {}
