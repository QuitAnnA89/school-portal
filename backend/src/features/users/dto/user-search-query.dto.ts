import { PositiveIntParam } from '@/common/decorators/index.js';
import { ValidateIf } from 'class-validator';
import { TrimmedUserText } from '../utils/index.js';

export abstract class UserSearchQueryDto {
  @ValidateIf(
    (_object: UserSearchQueryDto, value: unknown) => value !== undefined,
  )
  @TrimmedUserText()
  search?: string;

  @PositiveIntParam()
  page = 1;

  @PositiveIntParam(100)
  limit = 20;
}
