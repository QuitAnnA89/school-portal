import { REFRESH_TTL_MS } from '@/configs/jwt.config.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import {
  Injectable,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthRepository } from './auth.repository.js';
import { type LoginDto } from './dto/login.dto.js';
import { hashPassword, verifyPassword } from './password.js';
import { generateToken, hashToken } from './token.js';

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

    const roles = await this.usersRepository.findRolesByUserId(user.id);
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      roles,
    });

    const refreshToken = generateToken();
    await this.authRepository.createRefreshToken({
      user_id: user.id,
      token_hash: hashToken(refreshToken),
      expires_at: new Date(Date.now() + REFRESH_TTL_MS),
    });

    return { accessToken, refreshToken };
  }
}
