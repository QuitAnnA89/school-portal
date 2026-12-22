import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SessionsRepository } from './sessions.repository.js';

@Injectable()
export class SessionsCleanupService {
  private readonly logger = new Logger(SessionsCleanupService.name);

  constructor(private readonly sessionsRepository: SessionsRepository) {}

  @Cron('0 3 * * *')
  async cleanup(): Promise<void> {
    const { deletedSessions, deletedTokens } =
      await this.sessionsRepository.cleanup();
    this.logger.log(
      `Очистка завершена. Удалено сессий: ${deletedSessions}, refresh-токенов: ${deletedTokens}`,
    );
  }
}
