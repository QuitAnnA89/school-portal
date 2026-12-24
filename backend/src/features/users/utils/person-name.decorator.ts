import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, NotContains } from 'class-validator';

export function PersonName() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    IsNotEmpty(),
    NotContains('\u0000', {
      message: '$property содержит недопустимый символ',
      validateIf: (_object: unknown, value: unknown) =>
        typeof value === 'string',
    }),
  );
}
