import { EmailLinkToken } from '@/common/decorators/index.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@/common/security/index.js';
import { IsString, Length } from 'class-validator';

export class ResetPasswordDto {
  @EmailLinkToken()
  token: string;

  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  newPassword: string;
}
