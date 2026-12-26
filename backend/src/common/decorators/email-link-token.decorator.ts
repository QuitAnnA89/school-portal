import { applyDecorators } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';

export function EmailLinkToken() {
  return applyDecorators(
    Matches(/^[A-Za-z0-9_-]{43}$/),
    Length(43, 43),
    IsString(),
  );
}
