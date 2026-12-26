import { RequestLimitsModule } from '@/features/request-limits/index.js';
import { SmtpModule } from '@/infrastructure/smtp/index.js';
import { Module } from '@nestjs/common';
import { PasswordsController } from './passwords.controller.js';
import { PasswordsRepository } from './passwords.repository.js';
import { PasswordsService } from './passwords.service.js';

@Module({
  imports: [SmtpModule, RequestLimitsModule],
  controllers: [PasswordsController],
  providers: [PasswordsService, PasswordsRepository],
})
export class PasswordsModule {}
