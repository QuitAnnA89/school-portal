import { SubjectsModule } from '@/features/subjects/index.js';
import { Module } from '@nestjs/common';
import { GradeTypesController } from './grade-types.controller.js';
import { GradeTypesRepository } from './grade-types.repository.js';
import { GradeTypesService } from './grade-types.service.js';

@Module({
  imports: [SubjectsModule],
  providers: [GradeTypesService, GradeTypesRepository],
  controllers: [GradeTypesController],
  exports: [GradeTypesService],
})
export class GradeTypesModule {}
