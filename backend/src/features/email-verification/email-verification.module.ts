import { RequestLimitsModule } from '@/features/request-limits/index.js';
import { SmtpModule } from '@/infrastructure/smtp/index.js';
import { Module } from '@nestjs/common';
import { EmailVerificationController } from './email-verification.controller.js';
import { EmailVerificationRepository } from './email-verification.repository.js';
import { EmailVerificationService } from './email-verification.service.js';

@Module({
  imports: [SmtpModule, RequestLimitsModule],
  controllers: [EmailVerificationController],
  providers: [EmailVerificationRepository, EmailVerificationService],
})
export class EmailVerificationModule {}
