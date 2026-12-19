import { AcademicYearsModule } from '@/features/academic-years/academic-years.module.js';
import { Module } from '@nestjs/common';
import { TermsController } from './terms.controller.js';
import { TermsRepository } from './terms.repository.js';
import { TermsService } from './terms.service.js';

@Module({
  imports: [AcademicYearsModule],
  providers: [TermsService, TermsRepository],
  controllers: [TermsController],
  exports: [TermsService],
})
export class TermsModule {}
