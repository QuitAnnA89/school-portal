import {
  AuthRequiredException,
  ReloginRequiredException,
} from '@/common/exceptions/index.js';
import { SessionsService } from '@/features/sessions/index.js';
import { UsersService } from '@/features/users/index.js';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { type Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/index.js';

const BEARER_PREFIX = 'Bearer ';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly sessionsService: SessionsService,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic === true) {
      return true;
    }

    const header = request.headers.authorization;
    if (header === undefined) {
      throw new AuthRequiredException();
    }
    const scheme = header.slice(0, BEARER_PREFIX.length).toLowerCase();
    if (scheme !== BEARER_PREFIX.toLowerCase()) {
      throw new AuthRequiredException();
    }

    const token = header.slice(BEARER_PREFIX.length);

    let payload: Record<string, unknown>;
    try {
      payload =
        await this.jwtService.verifyAsync<Record<string, unknown>>(token);
    } catch {
      throw new AuthRequiredException();
    }

    const { sub, sid, exp } = payload;

    if (
      typeof exp !== 'number' ||
      typeof sub !== 'string' ||
      !isUUID(sub) ||
      typeof sid !== 'string' ||
      !isUUID(sid)
    ) {
      throw new AuthRequiredException();
    }

    const sessionActive = await this.sessionsService.getActiveSession(sub, sid);
    if (!sessionActive) {
      throw new AuthRequiredException();
    }

    const roles = await this.usersService.getActiveUserRoles(sub);
    if (roles === undefined) {
      throw new ReloginRequiredException();
    }

    request.user = { sub, sid, roles };
    return true;
  }
}
