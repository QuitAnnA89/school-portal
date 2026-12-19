import { Module } from '@nestjs/common';
import { SubjectsController } from './subjects.controller.js';
import { SubjectsRepository } from './subjects.repository.js';
import { SubjectsService } from './subjects.service.js';

@Module({
  providers: [SubjectsService, SubjectsRepository],
  controllers: [SubjectsController],
  exports: [SubjectsService],
})
export class SubjectsModule {}
