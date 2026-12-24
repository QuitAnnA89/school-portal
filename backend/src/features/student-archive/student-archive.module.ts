import { Module } from '@nestjs/common';
import { StudentArchiveController } from './student-archive.controller.js';
import { StudentArchiveRepository } from './student-archive.repository.js';
import { StudentArchiveService } from './student-archive.service.js';

@Module({
  controllers: [StudentArchiveController],
  providers: [StudentArchiveService, StudentArchiveRepository],
})
export class StudentArchiveModule {}
