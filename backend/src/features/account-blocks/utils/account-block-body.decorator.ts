import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';

const readBody = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const body: unknown = context.switchToHttp().getRequest<Request>().body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Тело запроса должно быть объектом');
    }
    // ValidationPipe удаляет служебные ключи до проверки whitelist.
    const unknownKeys = Object.keys(body).filter((key) => key !== 'userId');
    if (unknownKeys.length > 0) {
      throw new BadRequestException(
        unknownKeys.map((key) => `property ${key} should not exist`),
      );
    }
    return body;
  },
);

export function AccountBlockBody(): ParameterDecorator {
  return readBody(
    undefined,
    new ValidationPipe({ transform: true, validateCustomDecorators: true }),
  );
}
