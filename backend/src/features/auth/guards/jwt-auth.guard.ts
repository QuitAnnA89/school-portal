import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { type Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { AuthRequiredException } from '@/common/exceptions/auth-required.exception.js';
import { type JwtPayload } from '../interfaces/jwt-payload.js';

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

    try {
      request.user = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new AuthRequiredException();
    }

    return true;
  }
}
