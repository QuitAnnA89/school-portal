import { AdultSelectionDto } from '@/features/users/dto/index.js';
import {
  adminChangeActionEnum,
  type AdminChangeAction,
} from '@/infrastructure/db/schema/index.js';
import { IsIn } from 'class-validator';

export class PreviewAdminChangeDto extends AdultSelectionDto {
  @IsIn(adminChangeActionEnum.enumValues)
  action: AdminChangeAction;
}
