import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { GetUsersQueryDto } from '../dto/index.js';

const readQuery = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const { query } = context.switchToHttp().getRequest<Request>();
    const dto = new GetUsersQueryDto();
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

export function UsersQuery(): ParameterDecorator {
  return readQuery(
    new ValidationPipe({ transform: true, validateCustomDecorators: true }),
  );
}
