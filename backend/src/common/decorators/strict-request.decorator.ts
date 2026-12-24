import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';

const readInput = createParamDecorator(
  (
    { dto, read }: { dto: object; read: (request: Request) => object },
    context: ExecutionContext,
  ) => {
    const value = read(context.switchToHttp().getRequest<Request>());
    // ValidationPipe удаляет служебные ключи до проверки whitelist.
    const unknownKeys = Object.keys(value).filter(
      (key) => !Object.hasOwn(dto, key),
    );
    if (unknownKeys.length > 0) {
      throw new BadRequestException(
        unknownKeys.map((key) => `property ${key} should not exist`),
      );
    }
    return value;
  },
);

function strictInput(
  Dto: new () => object,
  read: (request: Request) => object,
): ParameterDecorator {
  return readInput(
    { dto: new Dto(), read },
    new ValidationPipe({ transform: true, validateCustomDecorators: true }),
  );
}

export function StrictQuery(QueryDto: new () => object): ParameterDecorator {
  return strictInput(QueryDto, ({ query }) => query);
}

export function StrictBody(BodyDto: new () => object): ParameterDecorator {
  return strictInput(BodyDto, (request) => {
    const body: unknown = request.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Тело запроса должно быть объектом');
    }
    return body;
  });
}
