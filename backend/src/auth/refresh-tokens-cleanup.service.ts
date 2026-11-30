import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AuthRepository } from './auth.repository.js';

@Injectable()
export class RefreshTokensCleanupService {
  private readonly logger = new Logger(RefreshTokensCleanupService.name);

  constructor(private readonly authRepository: AuthRepository) {}

  @Cron('0 3 * * *')
  async cleanup(): Promise<void> {
    const deleted = await this.authRepository.deleteExpiredRefreshTokens();
    this.logger.log(`Удалено протухших refresh-токенов: ${deleted}`);
  }
}
