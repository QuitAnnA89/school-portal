import {
  AuthRequiredException,
  ReloginRequiredException,
} from '@/common/exceptions/index.js';
import {
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '@/common/security/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { type Role } from '@/infrastructure/db/schema/index.js';
import { SessionsService } from '@/features/sessions/index.js';

import {
  ConflictException,
  Injectable,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '@/features/users/index.js';
import { type LoginDto } from './dto/index.js';
import type { IssuedTokens, JwtPayload } from './interfaces/index.js';

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyHash: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly sessionsService: SessionsService,
    private readonly requestLimitsService: RequestLimitsService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(generateToken());
  }

  async login(dto: LoginDto, ip: string | undefined): Promise<IssuedTokens> {
    this.requestLimitsService.assertLogin(ip, dto.identifier);
    const user = await this.usersService.getCredentialsByIdentifier(
      dto.identifier,
    );

    const passwordHash = user?.password_hash ?? this.dummyHash;
    const isPasswordValid = await verifyPassword(dto.password, passwordHash);

    if (user === undefined || !isPasswordValid) {
      throw new UnauthorizedException('Неверный логин или пароль');
    }

    const roles = await this.usersService.getActiveUserRoles(user.id);
    if (roles === undefined) {
      throw new UnauthorizedException('Неверный логин или пароль');
    }

    const rememberMe = dto.rememberMe ?? false;
    const session = await this.sessionsService.createSession(
      user.id,
      rememberMe,
      passwordHash,
      dto.identifier,
    );
    const accessToken = await this.signAccessToken(
      user.id,
      roles,
      session.sessionId,
    );

    return {
      accessToken,
      refreshToken: session.refreshToken,
      rememberMe,
      expiresAt: session.expiresAt,
    };
  }

  async refresh(refreshToken: string | undefined): Promise<IssuedTokens> {
    if (refreshToken === undefined) {
      throw new ReloginRequiredException();
    }

    const tokenHash = hashToken(refreshToken);

    const owner = await this.sessionsService.getRefreshTokenOwner(tokenHash);
    if (owner === undefined) {
      throw new ReloginRequiredException();
    }

    const roles = await this.usersService.getActiveUserRoles(owner.userId);
    if (roles === undefined) {
      await this.sessionsService.revokeAllForUser(owner, tokenHash);
      throw new ReloginRequiredException();
    }

    const nextRefreshToken = generateToken();
    const result = await this.sessionsService.rotate(
      tokenHash,
      hashToken(nextRefreshToken),
    );

    if (result.status === 'relogin') {
      throw new ReloginRequiredException();
    }
    if (result.status === 'reuse-conflict') {
      throw new ConflictException('Токен уже обновлён');
    }

    const accessToken = await this.signAccessToken(
      result.userId,
      roles,
      result.sessionId,
    );

    return {
      accessToken,
      refreshToken: nextRefreshToken,
      rememberMe: result.rememberMe,
      expiresAt: result.expiresAt,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    await this.sessionsService.logout(refreshToken);
  }

  async logoutAll(userId: string, sessionId: string): Promise<void> {
    const active = await this.sessionsService.logoutAll(userId, sessionId);
    if (!active) {
      throw new AuthRequiredException();
    }
  }

  private async signAccessToken(
    userId: string,
    roles: Role[],
    sessionId: string,
  ): Promise<string> {
    const payload: JwtPayload = { sub: userId, roles, sid: sessionId };
    return this.jwtService.signAsync(payload);
  }
}
