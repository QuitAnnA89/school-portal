import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@/common/security/index.js';
import { IsString, Length, Matches, ValidateIf } from 'class-validator';
import { PreviewAdminChangeDto } from './preview-admin-change.dto.js';

export class CreateAdminChangeDto extends PreviewAdminChangeDto {
  @Matches(/^[0-9a-f]{64}$/)
  previewToken: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  password?: string;
}
