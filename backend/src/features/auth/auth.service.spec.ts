import * as security from '@/common/security/index.js';
import { SessionsService } from '@/features/sessions/index.js';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { UsersService } from '@/features/users/index.js';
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

describe('AuthService', () => {
  let service: AuthService;
  let sessionsService: ReturnType<typeof createSessionsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;

  beforeEach(async () => {
    sessionsService = createSessionsServiceMock();
    usersService = createUsersServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: SessionsService, useValue: sessionsService },
        { provide: UsersService, useValue: usersService },
        {
          provide: JwtService,
          useValue: new JwtService({ secret: 'test-secret' }),
        },
      ],
    }).compile();

    service = module.get(AuthService);
    await service.onModuleInit();
  });

  describe('login', () => {
    it('401 и проверяет пароль против dummyHash, если пользователь не найден', async () => {
      usersService.getCredentialsByIdentifier.mockResolvedValue(undefined);
      const spy = vi.spyOn(security, 'verifyPassword');

      try {
        await expect(
          service.login({ identifier: 'unknown.login', password: PASSWORD }),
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
  });
});
