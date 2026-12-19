import { AuthRequiredException } from '@/common/exceptions/index.js';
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
import { type JwtPayload } from '../interfaces/index.js';

const BEARER_PREFIX = 'Bearer ';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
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

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new AuthRequiredException();
    }

    if (!isUUID(payload.sub) || !isUUID(payload.sid)) {
      throw new AuthRequiredException();
    }
    request.user = payload;
    return true;
  }
}
