import { NormalizeIdentifier } from '@/features/users/utils/index.js';
import { IsEmail } from 'class-validator';

export class ForgotPasswordDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;
}
