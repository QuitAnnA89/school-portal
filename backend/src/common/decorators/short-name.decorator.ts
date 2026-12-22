import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Length, NotContains } from 'class-validator';

export function ShortName() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    Length(1, 100),
    IsString(),
    NotContains('\u0000', {
      message: 'Название содержит недопустимый символ',
      validateIf: (_object: unknown, value: unknown) =>
        typeof value === 'string',
    }),
  );
}
