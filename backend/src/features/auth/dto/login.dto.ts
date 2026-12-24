import { PASSWORD_MAX_LENGTH } from '@/common/security/index.js';
import { NormalizeIdentifier } from '@/features/users/utils/index.js';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsLoginIdentifier } from '../decorators/index.js';

export class LoginDto {
  @NormalizeIdentifier()
  @IsLoginIdentifier()
  identifier: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ValidateIf((_dto: LoginDto, value: unknown) => value !== undefined)
  @IsBoolean()
  rememberMe?: boolean;
}
