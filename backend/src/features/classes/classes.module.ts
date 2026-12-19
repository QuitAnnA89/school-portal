import { AcademicYearsModule } from '@/features/academic-years/index.js';
import { UsersModule } from '@/features/users/index.js';
import { Module } from '@nestjs/common';
import { ClassesController } from './classes.controller.js';
import { ClassesRepository } from './classes.repository.js';
import { ClassesService } from './classes.service.js';

@Module({
  imports: [AcademicYearsModule, UsersModule],
  providers: [ClassesService, ClassesRepository],
  controllers: [ClassesController],
  exports: [ClassesService],
})
export class ClassesModule {}
