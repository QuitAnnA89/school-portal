import { UserSearchQueryDto } from '@/features/users/dto/index.js';
import { IsUUID, ValidateIf } from 'class-validator';

export class GetAccountBlocksQueryDto extends UserSearchQueryDto {
  @ValidateIf(
    (_object: GetAccountBlocksQueryDto, value: unknown) => value !== undefined,
  )
  @IsUUID()
  userId?: string;
}
