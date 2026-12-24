import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';

const readQuery = createParamDecorator(
  (dto: object, context: ExecutionContext) => {
    const { query } = context.switchToHttp().getRequest<Request>();
    // ValidationPipe удаляет служебные ключи до проверки whitelist.
    const unknownKeys = Object.keys(query).filter(
      (key) => !Object.hasOwn(dto, key),
    );
    if (unknownKeys.length > 0) {
      throw new BadRequestException(
        unknownKeys.map((key) => `property ${key} should not exist`),
      );
    }
    return query;
  },
);

export function StrictQuery(QueryDto: new () => object): ParameterDecorator {
  return readQuery(
    new QueryDto(),
    new ValidationPipe({ transform: true, validateCustomDecorators: true }),
  );
}
