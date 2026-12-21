import { AcademicYearsModule } from '@/features/academic-years/index.js';
import { Module } from '@nestjs/common';
import { SchoolBreaksController } from './school-breaks.controller.js';
import { SchoolBreaksRepository } from './school-breaks.repository.js';
import { SchoolBreaksService } from './school-breaks.service.js';

@Module({
  imports: [AcademicYearsModule],
  providers: [SchoolBreaksService, SchoolBreaksRepository],
  controllers: [SchoolBreaksController],
  exports: [SchoolBreaksService],
})
export class SchoolBreaksModule {}
