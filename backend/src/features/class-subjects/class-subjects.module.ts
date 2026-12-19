import { AcademicYearsModule } from '@/features/academic-years/index.js';
import { ClassesModule } from '@/features/classes/index.js';
import { SubjectsModule } from '@/features/subjects/index.js';
import { UsersModule } from '@/features/users/index.js';
import { Module } from '@nestjs/common';
import { ClassSubjectsController } from './class-subjects.controller.js';
import { ClassSubjectsRepository } from './class-subjects.repository.js';
import { ClassSubjectsService } from './class-subjects.service.js';

@Module({
  imports: [ClassesModule, AcademicYearsModule, SubjectsModule, UsersModule],
  providers: [ClassSubjectsService, ClassSubjectsRepository],
  controllers: [ClassSubjectsController],
  exports: [ClassSubjectsService],
})
export class ClassSubjectsModule {}
