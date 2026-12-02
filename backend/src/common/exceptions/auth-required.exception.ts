import { UnauthorizedException } from '@nestjs/common';

export class AuthRequiredException extends UnauthorizedException {
  constructor() {
    super('Требуется авторизация');
  }
}
