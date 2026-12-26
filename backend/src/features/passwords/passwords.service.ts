import { AuthRequiredException } from '@/common/exceptions/index.js';
import { hashPassword, verifyPassword } from '@/common/security/index.js';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { ChangePasswordDto } from './dto/index.js';
import { PasswordsRepository } from './passwords.repository.js';

@Injectable()
export class PasswordsService {
  constructor(private readonly passwordsRepository: PasswordsRepository) {}

  async changePassword(
    userId: string,
    sessionId: string,
    { currentPassword, newPassword }: ChangePasswordDto,
  ): Promise<void> {
    const currentPasswordHash =
      await this.passwordsRepository.findPasswordHash(userId);
    if (currentPasswordHash === undefined) {
      throw new AuthRequiredException();
    }

    if (!(await verifyPassword(currentPassword, currentPasswordHash))) {
      throw new BadRequestException('Неверный текущий пароль');
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException(
        'Новый пароль должен отличаться от текущего',
      );
    }

    const newPasswordHash = await hashPassword(newPassword);
    const changed = await this.passwordsRepository.changePassword(
      userId,
      sessionId,
      currentPasswordHash,
      newPasswordHash,
    );
    if (!changed) {
      throw new AuthRequiredException();
    }
  }
}
