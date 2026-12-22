import { Module } from '@nestjs/common';
import { TeacherWorkingDaysController } from './teacher-working-days.controller.js';
import { TeacherWorkingDaysRepository } from './teacher-working-days.repository.js';
import { TeacherWorkingDaysService } from './teacher-working-days.service.js';

@Module({
  providers: [TeacherWorkingDaysService, TeacherWorkingDaysRepository],
  controllers: [TeacherWorkingDaysController],
  exports: [TeacherWorkingDaysService],
})
export class TeacherWorkingDaysModule {}
