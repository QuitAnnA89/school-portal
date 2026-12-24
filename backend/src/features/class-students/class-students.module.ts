import { ClassesModule } from '@/features/classes/index.js';
import { Module } from '@nestjs/common';
import { ClassStudentsController } from './class-students.controller.js';
import { ClassStudentsRepository } from './class-students.repository.js';
import { ClassStudentsService } from './class-students.service.js';

@Module({
  imports: [ClassesModule],
  controllers: [ClassStudentsController],
  providers: [ClassStudentsService, ClassStudentsRepository],
})
export class ClassStudentsModule {}
