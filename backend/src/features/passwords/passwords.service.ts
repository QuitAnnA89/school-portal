import { AuthRequiredException } from '@/common/exceptions/index.js';
import { hashPassword, verifyPassword } from '@/common/security/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { ChangePasswordDto } from './dto/index.js';
import type { TemporaryPasswordResponse } from './interfaces/index.js';
import { PasswordsRepository } from './passwords.repository.js';

const TEMPORARY_PASSWORD_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TEMPORARY_PASSWORD_LENGTH = 8;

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

  generateTemporaryPassword(): TemporaryPasswordResponse {
    const temporaryPassword = Array.from(
      { length: TEMPORARY_PASSWORD_LENGTH },
      () =>
        TEMPORARY_PASSWORD_ALPHABET.charAt(
          randomInt(TEMPORARY_PASSWORD_ALPHABET.length),
        ),
    ).join('');
    return { temporaryPassword };
  }

  async issueTemporaryPassword(
    userId: string,
    actorId: string,
    actorSessionId: string,
  ): Promise<TemporaryPasswordResponse> {
    const targetId = userId.toLowerCase();
    const issuerId = actorId.toLowerCase();
    if (targetId === issuerId) {
      throw new ForbiddenException(
        'Недостаточно прав для выдачи временного пароля',
      );
    }

    const { temporaryPassword } = this.generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const result = await this.passwordsRepository.issueTemporaryPassword(
      targetId,
      issuerId,
      actorSessionId,
      passwordHash,
    );

    if (result === 'auth-required') {
      throw new AuthRequiredException();
    }
    if (result === 'forbidden') {
      throw new ForbiddenException(
        'Недостаточно прав для выдачи временного пароля',
      );
    }
    if (result === 'not-found') {
      throw new NotFoundException('Пользователь не найден');
    }
    if (result === 'blocked') {
      throw new ConflictException('Вход пользователя заблокирован');
    }

    return { temporaryPassword };
  }
}
