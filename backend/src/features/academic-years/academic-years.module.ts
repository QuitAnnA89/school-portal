import { Module } from '@nestjs/common';
import { AcademicYearsController } from './academic-years.controller.js';
import { AcademicYearsRepository } from './academic-years.repository.js';
import { AcademicYearsService } from './academic-years.service.js';

@Module({
  imports: [],
  providers: [AcademicYearsService, AcademicYearsRepository],
  controllers: [AcademicYearsController],
  exports: [AcademicYearsService],
})
export class AcademicYearsModule {}
