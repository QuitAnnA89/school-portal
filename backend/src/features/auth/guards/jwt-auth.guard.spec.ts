import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { JwtService } from '@nestjs/jwt';
import { Public } from '../decorators/index.js';
import { AuthRequiredException } from '@/common/exceptions/index.js';
import { type JwtPayload } from '../interfaces/index.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

class FakeController {
  @Public()
  publicRoute(this: void) {}

  privateRoute(this: void) {}
}

interface FakeRequest {
  headers: { authorization?: string };
  user?: JwtPayload;
}

function createContext(
  handler: () => void,
  request: FakeRequest,
): ExecutionContextHost {
  return new ExecutionContextHost([request], FakeController, handler);
}

describe('JwtAuthGuard', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  const guard = new JwtAuthGuard(jwtService, new Reflector());
  const payload: JwtPayload = {
    sub: 'd0feb475-170f-4de1-b8ab-e677f38781e1',
    roles: ['teacher'],
    sid: '53d55bcc-f196-4bb3-9f2e-23d8fe3ce3ce',
  };

  it('пропускает публичный маршрут без токена', async () => {
    const request: FakeRequest = { headers: {} };
    const context = createContext(
      FakeController.prototype.publicRoute,
      request,
    );

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('401, если заголовка authorization нет', async () => {
    const request: FakeRequest = { headers: {} };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );

    await expect(guard.canActivate(context)).rejects.toThrow(
      AuthRequiredException,
    );
  });

  it('401, если заголовок без префикса Bearer', async () => {
    const token = await jwtService.signAsync(payload);
    const request: FakeRequest = {
      headers: { authorization: token },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );
    await expect(guard.canActivate(context)).rejects.toThrow(
      AuthRequiredException,
    );
  });

  it('401, если вместо токена мусор', async () => {
    const garbageToken = 'garbageToken';
    const request: FakeRequest = {
      headers: { authorization: `Bearer ${garbageToken}` },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );
    await expect(guard.canActivate(context)).rejects.toThrow(
      AuthRequiredException,
    );
  });

  it('401, если токен подписан чужим секретом', async () => {
    const fakeSecret = 'fakeSecret';
    const fakeToken = await jwtService.signAsync(payload, {
      secret: fakeSecret,
    });
    const request: FakeRequest = {
      headers: { authorization: `Bearer ${fakeToken}` },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );
    await expect(guard.canActivate(context)).rejects.toThrow(
      AuthRequiredException,
    );
  });

  it('401, если токен истёк', async () => {
    const expiredToken = await jwtService.signAsync(payload, {
      expiresIn: -60,
    });
    const request: FakeRequest = {
      headers: { authorization: `Bearer ${expiredToken}` },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );
    await expect(guard.canActivate(context)).rejects.toThrow(
      AuthRequiredException,
    );
  });

  it.each([
    ['без sid', { sub: payload.sub, roles: payload.roles }],
    ['с некорректным sid', { ...payload, sid: 'invalid' }],
    ['с некорректным sub', { ...payload, sub: 'invalid' }],
  ] as const)('401 для подписанного токена %s', async (_label, claims) => {
    const token = await jwtService.signAsync(claims);
    const context = createContext(FakeController.prototype.privateRoute, {
      headers: { authorization: `Bearer ${token}` },
    });
    await expect(guard.canActivate(context)).rejects.toThrow(
      new AuthRequiredException(),
    );
  });

  it.each(['Bearer', 'bearer'])(
    'принимает префикс %s и записывает данные пользователя в request.user',
    async (prefix) => {
      const token = await jwtService.signAsync(payload);
      const request: FakeRequest = {
        headers: { authorization: `${prefix} ${token}` },
      };
      const context = createContext(
        FakeController.prototype.privateRoute,
        request,
      );

      expect(await guard.canActivate(context)).toBe(true);
      expect(request.user).toMatchObject(payload);
    },
  );
});
