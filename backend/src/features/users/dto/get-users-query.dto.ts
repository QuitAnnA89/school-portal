import { PositiveIntParam } from '@/common/decorators/index.js';
import { rolesEnum, type Role } from '@/infrastructure/db/schema/index.js';
import { IsIn, ValidateIf } from 'class-validator';
import { TrimmedUserText } from '../utils/index.js';

export class GetUsersQueryDto {
  @ValidateIf(
    (_object: GetUsersQueryDto, value: unknown) => value !== undefined,
  )
  @TrimmedUserText()
  search?: string;

  @ValidateIf(
    (_object: GetUsersQueryDto, value: unknown) => value !== undefined,
  )
  @IsIn(rolesEnum.enumValues)
  role?: Role;

  @PositiveIntParam()
  page = 1;

  @PositiveIntParam(100)
  limit = 20;
}
