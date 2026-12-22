import { Module } from '@nestjs/common';
import { AcademicYearCopyController } from './academic-year-copy.controller.js';
import { AcademicYearCopyRepository } from './academic-year-copy.repository.js';
import { AcademicYearCopyService } from './academic-year-copy.service.js';

@Module({
  controllers: [AcademicYearCopyController],
  providers: [AcademicYearCopyService, AcademicYearCopyRepository],
})
export class AcademicYearCopyModule {}
