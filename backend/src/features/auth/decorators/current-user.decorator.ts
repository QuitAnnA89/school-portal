import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { type Request } from 'express';
import { AuthRequiredException } from '@/common/exceptions/index.js';
import { type JwtPayload } from '../interfaces/index.js';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): JwtPayload => {
    const user = context.switchToHttp().getRequest<Request>().user;
    if (user === undefined) {
      throw new AuthRequiredException();
    }
    return user;
  },
);
