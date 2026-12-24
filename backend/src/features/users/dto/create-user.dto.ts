import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@/common/security/index.js';
import { IsOptional, IsString, Length } from 'class-validator';
import { PersonName } from '../utils/index.js';

export class CreateUserDto {
  @PersonName()
  name: string;

  @PersonName()
  lastName: string;

  @IsOptional()
  @PersonName()
  middleName?: string | null;

  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  password: string;
}
