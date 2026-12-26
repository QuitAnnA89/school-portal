import { AuthRequiredException } from '@/common/exceptions/index.js';
import {
  generateEmailLinkToken,
  getCurrentEmailLinkToken,
  getPortalOrigin,
  hashPassword,
  hashToken,
  isEmailLinkConfigured,
  verifyPassword,
} from '@/common/security/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { SmtpService } from '@/infrastructure/smtp/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import type { ChangePasswordDto, ResetPasswordDto } from './dto/index.js';
import type { TemporaryPasswordResponse } from './interfaces/index.js';
import { PasswordsRepository } from './passwords.repository.js';

const TEMPORARY_PASSWORD_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TEMPORARY_PASSWORD_LENGTH = 8;

@Injectable()
export class PasswordsService {
  constructor(
    private readonly passwordsRepository: PasswordsRepository,
    private readonly smtpService: SmtpService,
    private readonly requestLimitsService: RequestLimitsService,
  ) {}

  async forgotPassword(email: string, ip: string | undefined): Promise<void> {
    if (!this.smtpService.enabled) {
      throw new ServiceUnavailableException('Отправка почты отключена');
    }
    if (!isEmailLinkConfigured() || getPortalOrigin() === undefined) {
      throw new ServiceUnavailableException(
        'Восстановление пароля не настроено',
      );
    }
    if (!this.requestLimitsService.allowPasswordReset(ip)) {
      return;
    }

    const id = randomUUID();
    const tokenHash = hashToken(generateEmailLinkToken('reset-password', id));
    await this.passwordsRepository.createReset({ id, email, tokenHash });
  }

  async resetPassword({ token, newPassword }: ResetPasswordDto): Promise<void> {
    if (!isEmailLinkConfigured()) {
      throw new ServiceUnavailableException(
        'Восстановление пароля не настроено',
      );
    }

    const tokenHash = hashToken(token);
    const request = await this.passwordsRepository.findReset(tokenHash);
    if (
      request === undefined ||
      getCurrentEmailLinkToken('reset-password', request.id, tokenHash) ===
        undefined
    ) {
      throw new BadRequestException('Ссылка недействительна или устарела');
    }

    if (await verifyPassword(newPassword, request.passwordHash)) {
      throw new BadRequestException(
        'Новый пароль должен отличаться от текущего',
      );
    }
    const newPasswordHash = await hashPassword(newPassword);
    const reset = await this.passwordsRepository.resetPassword({
      id: request.id,
      userId: request.userId,
      currentPasswordHash: request.passwordHash,
      newPasswordHash,
      tokenHash,
    });
    if (!reset) {
      throw new BadRequestException('Ссылка недействительна или устарела');
    }
  }

  async changePassword(
    userId: string,
    sessionId: string,
    { currentPassword, newPassword }: ChangePasswordDto,
  ): Promise<void> {
    this.requestLimitsService.assertChangePassword(userId.toLowerCase());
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
    this.requestLimitsService.assertIssueTemporaryPassword(issuerId);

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
