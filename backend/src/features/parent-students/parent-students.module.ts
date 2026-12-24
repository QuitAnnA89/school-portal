import { Module } from '@nestjs/common';
import { ParentStudentsController } from './parent-students.controller.js';
import { ParentStudentsRepository } from './parent-students.repository.js';
import { ParentStudentsService } from './parent-students.service.js';

@Module({
  providers: [ParentStudentsService, ParentStudentsRepository],
  controllers: [ParentStudentsController],
})
export class ParentStudentsModule {}
