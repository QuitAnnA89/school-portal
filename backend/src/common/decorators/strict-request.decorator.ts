import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';

type RequestInput = { body: unknown; query: object };

function readBody(body: unknown) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Тело запроса должно быть объектом');
  }
  return body;
}

const readInput = createParamDecorator(
  (
    { dto, source }: { dto: object; source: keyof RequestInput },
    context: ExecutionContext,
  ) => {
    const request = context.switchToHttp().getRequest<RequestInput>();
    const value = source === 'body' ? readBody(request.body) : request.query;
    // ValidationPipe удаляет служебные ключи до проверки whitelist.
    const unknownKeys = Object.keys(value).filter(
      (key) => !Object.hasOwn(dto, key),
    );
    if (unknownKeys.length > 0) {
      throw new BadRequestException(
        unknownKeys.map((key) => `property ${key} should not exist`),
      );
    }
    if (source === 'body') {
      const nestedErrors = findUnexpectedPrototypeKeys(value);
      if (nestedErrors.length > 0) {
        throw new BadRequestException(nestedErrors);
      }
    }
    return value;
  },
);

// Nest и class-transformer удаляют эти ключи ещё до проверки вложенных DTO.
function findUnexpectedPrototypeKeys(value: object) {
  const errors: string[] = [];
  const pending = [{ value, path: '' }];
  for (const { value, path } of pending) {
    const entries: [string, unknown][] = Object.entries(value);
    for (const [key, child] of entries) {
      if (key === 'prototype' || Object.hasOwn(Object.prototype, key)) {
        errors.push(`${path}property ${key} should not exist`);
      } else if (typeof child === 'object' && child !== null) {
        pending.push({ value: child, path: `${path}${key}.` });
      }
    }
  }
  return errors;
}

function strictInput(
  Dto: new () => object,
  source: keyof RequestInput,
): ParameterDecorator {
  return readInput(
    { dto: new Dto(), source },
    new ValidationPipe({
      transform: true,
      validateCustomDecorators: true,
      whitelist: source === 'body',
      forbidNonWhitelisted: source === 'body',
    }),
  );
}

export function StrictQuery(QueryDto: new () => object): ParameterDecorator {
  return strictInput(QueryDto, 'query');
}

export function StrictBody(BodyDto: new () => object): ParameterDecorator {
  return strictInput(BodyDto, 'body');
}
