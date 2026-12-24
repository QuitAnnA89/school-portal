import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export function DecimalId() {
  return PositiveIntParam();
}

// Преобразуем строки в числа только в параметрах URL.
export function PositiveIntParam(max = 2_147_483_647) {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
    ),
    IsInt(),
    Min(1),
    Max(max),
  );
}
