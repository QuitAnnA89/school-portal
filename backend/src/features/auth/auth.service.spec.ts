import { ReloginRequiredException } from '@/common/exceptions/relogin-required.exception.js';
import { hashPassword } from '@/common/security/password.js';
import { hashToken } from '@/common/security/token.js';
import { REFRESH_TTL_MS } from '@/features/auth/configs/jwt.config.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import {
  type RefreshToken,
  type User,
} from '@/infrastructure/db/schema/index.js';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { type JwtPayload } from './interfaces/jwt-payload.js';

function createAuthRepositoryMock() {
  return {
    revokeRefreshToken: vi.fn<AuthRepository['revokeRefreshToken']>(),
    revokeAllUserRefreshTokens:
      vi.fn<AuthRepository['revokeAllUserRefreshTokens']>(),
    createRefreshToken: vi.fn<AuthRepository['createRefreshToken']>(),
    findRefreshTokenByHash: vi.fn<AuthRepository['findRefreshTokenByHash']>(),
  };
}

function createUsersRepositoryMock() {
  return {
    findUserByEmail: vi.fn<UsersRepository['findUserByEmail']>(),
    findUserById: vi.fn<UsersRepository['findUserById']>(),
    findRolesByUserId: vi.fn<UsersRepository['findRolesByUserId']>(),
  };
}
const PASSWORD = 'correct-password';

describe('AuthService', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });

  let service: AuthService;
  let authRepository: ReturnType<typeof createAuthRepositoryMock>;
  let usersRepository: ReturnType<typeof createUsersRepositoryMock>;

  let passwordHash: string;
  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
  });

  beforeEach(async () => {
    authRepository = createAuthRepositoryMock();
    usersRepository = createUsersRepositoryMock();

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: AuthRepository, useValue: authRepository },
        { provide: UsersRepository, useValue: usersRepository },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get(AuthService);

    await service.onModuleInit();
  });

  function makeUser(overrides: Partial<User> = {}): User {
    return {
      id: 'user-1',
      email: 'teacher@school.test',
      password_hash: passwordHash,
      name: 'Иван',
      middle_name: null,
      last_name: 'Петров',
      created_at: new Date(),
      updated_at: new Date(),
      deleted_at: null,
      ...overrides,
    };
  }

  describe('login', () => {
    it('выдаёт токены и сохраняет хэш refresh-токена', async () => {
      const user = makeUser();
      usersRepository.findUserByEmail.mockResolvedValue(user);
      usersRepository.findRolesByUserId.mockResolvedValue(['teacher']);

      const result = await service.login({
        email: user.email,
        password: PASSWORD,
      });

      const accessPayload = await jwtService.verifyAsync<JwtPayload>(
        result.accessToken,
      );
      const tokenHash = hashToken(result.refreshToken);

      expect(accessPayload).toMatchObject({ sub: user.id, roles: ['teacher'] });
      expect(authRepository.createRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: user.id,
          token_hash: tokenHash,
        }),
      );
    });

    it('401, если пользователя с таким email нет', async () => {
      usersRepository.findUserByEmail.mockResolvedValue(undefined);
      await expect(
        service.login({
          email: 'fake@mail.com',
          password: PASSWORD,
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('401, если пользователь удалён', async () => {
      const user = makeUser({ deleted_at: new Date() });
      usersRepository.findUserByEmail.mockResolvedValue(user);
      await expect(
        service.login({
          email: user.email,
          password: PASSWORD,
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('401, если пароль неверный', async () => {
      const user = makeUser();
      usersRepository.findUserByEmail.mockResolvedValue(user);
      const wrongPass = 'wrongPass';
      await expect(
        service.login({
          email: user.email,
          password: wrongPass,
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });
  });

  const TOKEN = 'refresh-token';
  function makeRefreshToken(
    overrides: Partial<RefreshToken> = {},
  ): RefreshToken {
    return {
      id: 'refreshToken',
      user_id: 'user-1',
      token_hash: hashToken(TOKEN),
      expires_at: new Date(Date.now() + REFRESH_TTL_MS),
      revoked_at: null,
      created_at: new Date(),
      ...overrides,
    };
  }
  describe('refresh', () => {
    it('401, если cookie с токеном нет', async () => {
      await expect(service.refresh(undefined)).rejects.toThrow(
        ReloginRequiredException,
      );
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('кража: токен уже погашен → гасит все сессии и 401', async () => {
      authRepository.revokeRefreshToken.mockResolvedValue(undefined);
      const token = makeRefreshToken({ revoked_at: new Date() });
      authRepository.findRefreshTokenByHash.mockResolvedValue(token);

      await expect(service.refresh(TOKEN)).rejects.toThrow(
        ReloginRequiredException,
      );
      expect(authRepository.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        token.user_id,
      );
    });

    it('401 без гашения всех сессий, если токена нет в базе', async () => {
      authRepository.findRefreshTokenByHash.mockResolvedValue(undefined);
      authRepository.revokeRefreshToken.mockResolvedValue(undefined);
      await expect(service.refresh(TOKEN)).rejects.toThrow(
        ReloginRequiredException,
      );
      expect(authRepository.revokeAllUserRefreshTokens).not.toHaveBeenCalled();
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('401 без гашения всех сессий, если токен истёк', async () => {
      const expiredToken = makeRefreshToken({
        expires_at: new Date(Date.now() - REFRESH_TTL_MS),
      });
      authRepository.findRefreshTokenByHash.mockResolvedValue(expiredToken);
      authRepository.revokeRefreshToken.mockResolvedValue(undefined);
      await expect(service.refresh(TOKEN)).rejects.toThrow(
        ReloginRequiredException,
      );
      expect(authRepository.revokeAllUserRefreshTokens).not.toHaveBeenCalled();
      expect(authRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('удалённый пользователь → гасит все сессии и 401', async () => {
      const user = makeUser({ deleted_at: new Date() });
      usersRepository.findUserById.mockResolvedValue(user);
      authRepository.revokeRefreshToken.mockResolvedValue(user.id);
      await expect(service.refresh(TOKEN)).rejects.toThrow(
        ReloginRequiredException,
      );
      expect(authRepository.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        user.id,
      );
    });

    it('ротация: гасит старый токен и выдаёт новую пару', async () => {
      const user = makeUser();
      usersRepository.findUserById.mockResolvedValue(user);
      authRepository.revokeRefreshToken.mockResolvedValue(user.id);
      usersRepository.findRolesByUserId.mockResolvedValue(['teacher']);
      const newTokens = await service.refresh(TOKEN);
      const accessPayload = await jwtService.verifyAsync<JwtPayload>(
        newTokens.accessToken,
      );
      expect(authRepository.revokeRefreshToken).toHaveBeenCalledWith(
        hashToken(TOKEN),
      );
      expect(authRepository.createRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: user.id,
          token_hash: hashToken(newTokens.refreshToken),
        }),
      );
      expect(accessPayload).toMatchObject({ sub: user.id, roles: ['teacher'] });
      expect(authRepository.revokeAllUserRefreshTokens).not.toHaveBeenCalled();
    });
  });
  describe('logout', () => {
    it('выход: гасит токен', async () => {
      await service.logout(TOKEN);
      expect(authRepository.revokeRefreshToken).toHaveBeenCalledWith(
        hashToken(TOKEN),
      );
    });
    it('выход: выходит, если нет токена', async () => {
      await service.logout(undefined);
      expect(authRepository.revokeRefreshToken).not.toHaveBeenCalled();
    });
  });
});
