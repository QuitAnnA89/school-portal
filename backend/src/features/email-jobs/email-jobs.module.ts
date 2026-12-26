import { SmtpModule } from '@/infrastructure/smtp/index.js';
import { Module } from '@nestjs/common';
import { EmailJobsController } from './email-jobs.controller.js';
import { EmailJobsRepository } from './email-jobs.repository.js';
import { EmailJobsService } from './email-jobs.service.js';

@Module({
  imports: [SmtpModule],
  controllers: [EmailJobsController],
  providers: [EmailJobsService, EmailJobsRepository],
  exports: [EmailJobsService],
})
export class EmailJobsModule {}
