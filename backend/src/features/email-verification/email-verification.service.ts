import { AuthRequiredException } from '@/common/exceptions/index.js';
import {
  generateEmailLinkToken,
  getCurrentEmailLinkToken,
  getPortalOrigin,
  hashToken,
  isEmailLinkConfigured,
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
import { randomUUID } from 'node:crypto';
import { EmailVerificationRepository } from './email-verification.repository.js';
import type { EmailVerificationResponse } from './interfaces/index.js';

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly emailVerificationRepository: EmailVerificationRepository,
    private readonly smtpService: SmtpService,
    private readonly requestLimitsService: RequestLimitsService,
  ) {}

  async getEmail(userId: string): Promise<EmailVerificationResponse> {
    const result = await this.emailVerificationRepository.findEmail(
      userId.toLowerCase(),
    );
    if (result === 'blocked') {
      throw new ConflictException('Вход пользователя заблокирован');
    }
    if (typeof result === 'string') {
      throw new NotFoundException('Пользователь не найден');
    }
    return result;
  }

  async requestEmail(
    userId: string,
    sessionId: string,
    email: string,
  ): Promise<void> {
    const owner = userId.toLowerCase();
    await this.createRequest(owner, sessionId, owner, email);
  }

  async requestOtherEmail(
    actorId: string,
    sessionId: string,
    userId: string,
    email: string,
  ): Promise<void> {
    const actor = actorId.toLowerCase();
    const target = userId.toLowerCase();
    if (actor === target) {
      throw new ForbiddenException('Недостаточно прав для изменения почты');
    }
    await this.createRequest(actor, sessionId, target, email);
  }

  async confirmEmail(token: string): Promise<void> {
    if (!isEmailLinkConfigured()) {
      throw new ServiceUnavailableException('Подтверждение почты не настроено');
    }
    const tokenHash = hashToken(token);
    const result = await this.emailVerificationRepository.confirmRequest(
      tokenHash,
      (id) =>
        getCurrentEmailLinkToken('verify-email', id, tokenHash) !== undefined,
    );
    if (result === 'invalid') {
      throw new BadRequestException('Ссылка недействительна или устарела');
    }
    if (result === 'occupied') {
      throw new ConflictException('Пользователь с таким email уже существует');
    }
  }

  private async createRequest(
    actorId: string,
    sessionId: string,
    userId: string,
    email: string,
  ) {
    if (!this.smtpService.enabled) {
      throw new ServiceUnavailableException('Отправка почты отключена');
    }
    if (!isEmailLinkConfigured() || getPortalOrigin() === undefined) {
      throw new ServiceUnavailableException('Подтверждение почты не настроено');
    }

    this.requestLimitsService.assertEmailRequest(actorId);
    const id = randomUUID();
    const tokenHash = hashToken(generateEmailLinkToken('verify-email', id));
    const result = await this.emailVerificationRepository.createRequest(
      actorId,
      sessionId,
      userId,
      {
        id,
        email,
        tokenHash,
      },
    );
    switch (result) {
      case 'unauthorized':
        throw new AuthRequiredException();
      case 'not-found':
        throw new NotFoundException('Пользователь не найден');
      case 'forbidden':
        throw new ForbiddenException('Недостаточно прав для изменения почты');
      case 'blocked':
        throw new ConflictException('Вход пользователя заблокирован');
      case 'already-verified':
        throw new ConflictException('Почта уже подтверждена');
      case 'occupied':
        throw new ConflictException(
          'Пользователь с таким email уже существует',
        );
    }
  }
}
