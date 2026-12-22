import { Module } from '@nestjs/common';
import { SessionsCleanupService } from './sessions-cleanup.service.js';
import { SessionsRepository } from './sessions.repository.js';
import { SessionsService } from './sessions.service.js';

@Module({
  providers: [SessionsService, SessionsRepository, SessionsCleanupService],
  exports: [SessionsService],
})
export class SessionsModule {}
