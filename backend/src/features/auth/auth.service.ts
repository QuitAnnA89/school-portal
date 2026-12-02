import { ReloginRequiredException } from '@/common/exceptions/relogin-required.exception.js';
import { hashPassword, verifyPassword } from '@/common/security/password.js';
import { generateToken, hashToken } from '@/common/security/token.js';
import { REFRESH_TTL_MS } from '@/features/auth/configs/jwt.config.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import {
  Injectable,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthRepository } from './auth.repository.js';
import { type LoginDto } from './dto/login.dto.js';
import { type JwtPayload } from './interfaces/jwt-payload.js';

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyHash: string;

  constructor(
    private readonly authRepository: AuthRepository,
    private readonly usersRepository: UsersRepository,
    private readonly jwtService: JwtService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(generateToken());
  }

  async login(
    dto: LoginDto,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const user = await this.usersRepository.findUserByEmail(dto.email);

    const passwordHash = user?.password_hash ?? this.dummyHash;
    const isPasswordValid = await verifyPassword(dto.password, passwordHash);

    if (user === undefined || user.deleted_at !== null || !isPasswordValid) {
      throw new UnauthorizedException('Неверный email или пароль');
    }

    return this.issueTokens(user.id);
  }

  async refresh(
    refreshToken: string | undefined,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    if (refreshToken === undefined) {
      throw new ReloginRequiredException();
    }

    const tokenHash = hashToken(refreshToken);
    const userId = await this.authRepository.revokeRefreshToken(tokenHash);

    if (userId === undefined) {
      const token = await this.authRepository.findRefreshTokenByHash(tokenHash);
      if (token !== undefined && token.revoked_at !== null) {
        await this.authRepository.revokeAllUserRefreshTokens(token.user_id);
      }
      throw new ReloginRequiredException();
    }

    const user = await this.usersRepository.findUserById(userId);
    if (user === undefined || user.deleted_at !== null) {
      await this.authRepository.revokeAllUserRefreshTokens(userId);
      throw new ReloginRequiredException();
    }

    return this.issueTokens(userId);
  }

  private async issueTokens(
    userId: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const roles = await this.usersRepository.findRolesByUserId(userId);
    const payload: JwtPayload = { sub: userId, roles };
    const accessToken = await this.jwtService.signAsync(payload);
    const refreshToken = generateToken();

    await this.authRepository.createRefreshToken({
      user_id: userId,
      token_hash: hashToken(refreshToken),
      expires_at: new Date(Date.now() + REFRESH_TTL_MS),
    });
    return { accessToken, refreshToken };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) {
      return;
    }
    await this.authRepository.revokeRefreshToken(hashToken(refreshToken));
  }
}
