import { generateToken, hashToken } from '@/common/security/index.js';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { SESSION_TTL_MS, isSessionActive } from './session-policy.js';
import type {
  CreatedSession,
  RefreshTokenOwner,
  RotateResult,
} from './interfaces/index.js';
import { SessionsRepository } from './sessions.repository.js';

@Injectable()
export class SessionsService {
  constructor(private readonly sessionsRepository: SessionsRepository) {}

  async createSession(
    userId: string,
    rememberMe: boolean,
    verifiedPasswordHash: string,
    verifiedIdentifier: string,
  ): Promise<CreatedSession> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    const refreshToken = generateToken();

    const session = await this.sessionsRepository.createSession({
      user_id: userId,
      verified_password_hash: verifiedPasswordHash,
      verified_identifier: verifiedIdentifier,
      remember_me: rememberMe,
      created_at: now,
      expires_at: expiresAt,
      token_hash: hashToken(refreshToken),
    });

    if (session === undefined) {
      throw new UnauthorizedException('Неверный логин или пароль');
    }

    return {
      sessionId: session.id,
      refreshToken,
      expiresAt: session.expires_at,
    };
  }

  async getActiveSession(userId: string, sessionId: string): Promise<boolean> {
    const lifetime = await this.sessionsRepository.findSessionLifetime(
      sessionId,
      userId,
    );
    if (lifetime === undefined) {
      return false;
    }
    return isSessionActive(lifetime, new Date());
  }

  async getRefreshTokenOwner(
    tokenHash: string,
  ): Promise<RefreshTokenOwner | undefined> {
    return this.sessionsRepository.findRefreshTokenOwner(tokenHash);
  }

  async rotate(tokenHash: string, newTokenHash: string): Promise<RotateResult> {
    return this.sessionsRepository.rotateRefreshToken(tokenHash, newTokenHash);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) {
      return;
    }
    await this.sessionsRepository.revokeSessionByTokenHash(
      hashToken(refreshToken),
    );
  }

  async revokeAllForUser(
    owner: RefreshTokenOwner,
    tokenHash: string,
  ): Promise<void> {
    await this.sessionsRepository.revokeAllForOwner(
      owner.userId,
      owner.sessionId,
      tokenHash,
    );
  }

  async logoutAll(userId: string, sessionId: string): Promise<boolean> {
    return this.sessionsRepository.revokeAllForOwner(userId, sessionId);
  }
}
