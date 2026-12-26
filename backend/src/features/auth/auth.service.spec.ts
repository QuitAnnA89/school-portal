import * as security from '@/common/security/index.js';
import { RequestLimitsService } from '@/features/request-limits/index.js';
import { SessionsService } from '@/features/sessions/index.js';
import { UsersService } from '@/features/users/index.js';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AuthService } from './auth.service.js';

function createSessionsServiceMock() {
  return {
    createSession: vi.fn<SessionsService['createSession']>(),
  };
}

function createUsersServiceMock() {
  return {
    getCredentialsByIdentifier:
      vi.fn<UsersService['getCredentialsByIdentifier']>(),
    getActiveUserRoles: vi.fn<UsersService['getActiveUserRoles']>(),
  };
}

const PASSWORD = 'correct-password';
const ip = '192.0.2.1';

describe('AuthService', () => {
  let service: AuthService;
  let limits: RequestLimitsService;
  let sessionsService: ReturnType<typeof createSessionsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;

  beforeEach(async () => {
    sessionsService = createSessionsServiceMock();
    usersService = createUsersServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        RequestLimitsService,
        { provide: SessionsService, useValue: sessionsService },
        { provide: UsersService, useValue: usersService },
        {
          provide: JwtService,
          useValue: new JwtService({ secret: 'test-secret' }),
        },
      ],
    }).compile();
    service = module.get(AuthService);
    limits = module.get(RequestLimitsService);
    await service.onModuleInit();
  });

  describe('login', () => {
    it('401 и проверяет пароль против dummyHash, если пользователь не найден', async () => {
      usersService.getCredentialsByIdentifier.mockResolvedValue(undefined);
      const spy = vi.spyOn(security, 'verifyPassword');

      try {
        await expect(
          service.login(
            { identifier: 'unknown.login', password: PASSWORD },
            ip,
          ),
        ).rejects.toThrow(
          new UnauthorizedException('Неверный логин или пароль'),
        );

        expect(spy).toHaveBeenCalledOnce();
        expect(spy).toHaveBeenCalledWith(
          PASSWORD,
          expect.stringMatching(/^\$argon2/),
        );
        expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
        expect(sessionsService.createSession).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it('отказывает после исчерпания лимита до поиска пользователя и проверки пароля', async () => {
      const identifier = 'unknown.login';
      for (let attempt = 0; attempt < 10; attempt += 1) {
        limits.assertLogin(ip, identifier);
      }
      const verifyPassword = vi.spyOn(security, 'verifyPassword');

      try {
        await expect(
          service.login({ identifier, password: PASSWORD }, ip),
        ).rejects.toThrow(
          new HttpException(
            'Слишком много запросов. Повторите через минуту.',
            429,
          ),
        );
        expect(usersService.getCredentialsByIdentifier).not.toHaveBeenCalled();
        expect(verifyPassword).not.toHaveBeenCalled();
        expect(sessionsService.createSession).not.toHaveBeenCalled();
      } finally {
        verifyPassword.mockRestore();
      }
    });
  });
});
