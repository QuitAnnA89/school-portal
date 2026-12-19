import { UnauthorizedException } from '@nestjs/common';

export class ReloginRequiredException extends UnauthorizedException {
  constructor() {
    super('Требуется повторный вход');
  }
}
