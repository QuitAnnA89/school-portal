import { NormalizeIdentifier } from '@/features/users/utils/index.js';
import { IsEmail } from 'class-validator';

export class RequestEmailVerificationDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;
}
