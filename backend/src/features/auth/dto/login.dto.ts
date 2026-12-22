import { PASSWORD_MAX_LENGTH } from '@/common/security/index.js';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsLoginIdentifier } from '../decorators/index.js';

export class LoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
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
