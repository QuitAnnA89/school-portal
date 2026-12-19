import { type Role } from '@/infrastructure/db/schema/index.js';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Request } from 'express';
import { ROLES_KEY } from '../decorators/index.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredRoles === undefined) {
      return true;
    }

    const user = context.switchToHttp().getRequest<Request>().user;
    if (user === undefined) {
      return false;
    }

    if (user.roles.includes('admin')) {
      return true;
    }

    return requiredRoles.some((role) => user.roles.includes(role));
  }
}
