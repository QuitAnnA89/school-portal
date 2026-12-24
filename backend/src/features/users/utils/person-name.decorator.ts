import { applyDecorators } from '@nestjs/common';
import { IsNotEmpty } from 'class-validator';
import { TrimmedUserText } from './trimmed-user-text.decorator.js';

export function PersonName() {
  return applyDecorators(TrimmedUserText(), IsNotEmpty());
}
