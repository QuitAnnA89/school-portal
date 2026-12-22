import { AuthRequiredException } from '@/common/exceptions/index.js';
import { SessionsService } from '@/features/sessions/index.js';
import { UsersService } from '@/features/users/index.js';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Public } from '../decorators/index.js';
import type { JwtPayload } from '../interfaces/index.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

class TestController {
  @Public()
  publicRoute(this: void) {}

  privateRoute(this: void) {}
}

interface TestRequest {
  headers: { authorization?: string };
  user?: JwtPayload;
}

function createContext(
  handler: () => void,
  request: TestRequest,
): ExecutionContextHost {
  return new ExecutionContextHost([request], TestController, handler);
}

function createSessionsServiceMock() {
  return {
    getActiveSession: vi.fn<SessionsService['getActiveSession']>(),
  };
}

function createUsersServiceMock() {
  return {
    getActiveUserRoles: vi.fn<UsersService['getActiveUserRoles']>(),
  };
}

const sub = 'd0feb475-170f-4de1-b8ab-e677f38781e1';
const sid = '53d55bcc-f196-4bb3-9f2e-23d8fe3ce3ce';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwtService: JwtService;
  let sessionsService: ReturnType<typeof createSessionsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;

  beforeEach(async () => {
    jwtService = new JwtService({
      secret: 'test-secret',
      signOptions: { expiresIn: '15m' },
    });
    sessionsService = createSessionsServiceMock();
    usersService = createUsersServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: SessionsService, useValue: sessionsService },
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();
    guard = module.get(JwtAuthGuard);
  });

  describe('canActivate', () => {
    it('пропускает публичный маршрут с просроченным Bearer и не вызывает сервисы', async () => {
      const expiredToken = await jwtService.signAsync(
        { sub, roles: ['teacher'], sid },
        { expiresIn: -60 },
      );
      const request: TestRequest = {
        headers: { authorization: `Bearer ${expiredToken}` },
      };
      const context = createContext(
        TestController.prototype.publicRoute,
        request,
      );

      expect(await guard.canActivate(context)).toBe(true);
      expect(sessionsService.getActiveSession).not.toHaveBeenCalled();
      expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
    });

    const payload = { sub, sid, roles: ['teacher'] };
    it.each<[string, () => string | undefined]>([
      ['без заголовка', () => undefined],
      ['без префикса Bearer', () => jwtService.sign(payload)],
      ['с некорректным токеном', () => 'Bearer garbageToken'],
      [
        'с чужой подписью',
        () =>
          'Bearer ' + jwtService.sign(payload, { secret: 'foreign-secret' }),
      ],
      [
        'с истёкшим сроком',
        () => 'Bearer ' + jwtService.sign(payload, { expiresIn: -60 }),
      ],
      [
        'без exp',
        () =>
          'Bearer ' + new JwtService({ secret: 'test-secret' }).sign(payload),
      ],
      [
        'без sid',
        () => 'Bearer ' + jwtService.sign({ sub, roles: payload.roles }),
      ],
      [
        'с некорректным sid',
        () => 'Bearer ' + jwtService.sign({ ...payload, sid: 'invalid' }),
      ],
      [
        'с некорректным sub',
        () => 'Bearer ' + jwtService.sign({ ...payload, sub: 'invalid' }),
      ],
    ])(
      'отклоняет запрос %s до обращения к сервисам',
      async (_label, makeAuthorization) => {
        const authorization = makeAuthorization();
        const context = createContext(TestController.prototype.privateRoute, {
          headers: authorization === undefined ? {} : { authorization },
        });

        await expect(guard.canActivate(context)).rejects.toThrow(
          new AuthRequiredException(),
        );
        expect(sessionsService.getActiveSession).not.toHaveBeenCalled();
        expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
      },
    );

    it('401 «Требуется авторизация» и не читает роли, если сессия не активна', async () => {
      sessionsService.getActiveSession.mockResolvedValue(false);
      const token = jwtService.sign(payload);

      const context = createContext(TestController.prototype.privateRoute, {
        headers: { authorization: `Bearer ${token}` },
      });
      await expect(guard.canActivate(context)).rejects.toThrow(
        new AuthRequiredException(),
      );
      expect(sessionsService.getActiveSession).toHaveBeenCalledWith(sub, sid);
      expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
    });

    it.each(['Bearer', 'bearer'])(
      'заменяет устаревший admin из JWT на актуальные роли из БД в request.user (%s)',
      async (prefix) => {
        sessionsService.getActiveSession.mockResolvedValue(true);
        usersService.getActiveUserRoles.mockResolvedValue(['teacher']);
        const token = await jwtService.signAsync({
          sub,
          roles: ['admin'],
          sid,
        });

        const request: TestRequest = {
          headers: { authorization: `${prefix} ${token}` },
        };
        const context = createContext(
          TestController.prototype.privateRoute,
          request,
        );

        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(request.user).toEqual({ sub, sid, roles: ['teacher'] });
        expect(sessionsService.getActiveSession).toHaveBeenCalledWith(sub, sid);
        expect(usersService.getActiveUserRoles).toHaveBeenCalledWith(sub);
      },
    );

    it('пробрасывает сбой чтения сессии, не превращая его в 401', async () => {
      sessionsService.getActiveSession.mockRejectedValue(
        new Error('сбой сессии'),
      );
      const token = jwtService.sign(payload);

      const context = createContext(TestController.prototype.privateRoute, {
        headers: { authorization: `Bearer ${token}` },
      });
      await expect(guard.canActivate(context)).rejects.toThrow('сбой сессии');
      expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
    });

    it('пробрасывает сбой чтения ролей, не превращая его в 401', async () => {
      sessionsService.getActiveSession.mockResolvedValue(true);
      usersService.getActiveUserRoles.mockRejectedValue(
        new Error('сбой ролей'),
      );
      const token = jwtService.sign(payload);

      const context = createContext(TestController.prototype.privateRoute, {
        headers: { authorization: `Bearer ${token}` },
      });
      await expect(guard.canActivate(context)).rejects.toThrow('сбой ролей');
    });
  });
});
