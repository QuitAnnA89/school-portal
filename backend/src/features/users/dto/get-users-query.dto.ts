import { rolesEnum, type Role } from '@/infrastructure/db/schema/index.js';
import { IsIn, ValidateIf } from 'class-validator';
import { UserSearchQueryDto } from './user-search-query.dto.js';

export class GetUsersQueryDto extends UserSearchQueryDto {
  @ValidateIf(
    (_object: GetUsersQueryDto, value: unknown) => value !== undefined,
  )
  @IsIn(rolesEnum.enumValues)
  role?: Role;
}
