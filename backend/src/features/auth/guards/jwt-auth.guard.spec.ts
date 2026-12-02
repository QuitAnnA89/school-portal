import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { JwtService } from '@nestjs/jwt';
import { Public } from '../decorators/public.decorator.js';
import { AuthRequiredException } from '@/common/exceptions/auth-required.exception.js';
import { type JwtPayload } from '../interfaces/jwt-payload.js';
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
  const payload: JwtPayload = { sub: 'user-1', roles: ['teacher'] };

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

  it('пропускает с валидным токеном и кладёт payload в request.user', async () => {
    const token = await jwtService.signAsync(payload);
    const request: FakeRequest = {
      headers: { authorization: `Bearer ${token}` },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );

    expect(await guard.canActivate(context)).toBe(true);
    expect(request.user).toMatchObject(payload);
  });
  it('пропускает с валидным токеном и кладёт payload в request.user, пропускает bearer в нижнем регистре', async () => {
    const token = await jwtService.signAsync(payload);
    const request: FakeRequest = {
      headers: { authorization: `bearer ${token}` },
    };
    const context = createContext(
      FakeController.prototype.privateRoute,
      request,
    );

    expect(await guard.canActivate(context)).toBe(true);
    expect(request.user).toMatchObject(payload);
  });
});
