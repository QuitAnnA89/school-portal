import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, NotContains } from 'class-validator';

export function TrimmedUserText() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    NotContains('\u0000', {
      message: '$property содержит недопустимый символ',
      validateIf: (_object: unknown, value: unknown) =>
        typeof value === 'string',
    }),
  );
}
