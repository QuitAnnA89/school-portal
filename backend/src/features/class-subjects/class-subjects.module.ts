import { AcademicYearsModule } from '@/features/academic-years/academic-years.module.js';
import { ClassesModule } from '@/features/classes/classes.module.js';
import { SubjectsModule } from '@/features/subjects/subjects.module.js';
import { UsersModule } from '@/features/users/users.module.js';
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
