import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@/common/security/index.js';
import { IsString, Length } from 'class-validator';
import { UserNameDto } from './user-name.dto.js';

export class CreateUserDto extends UserNameDto {
  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  password: string;
}
