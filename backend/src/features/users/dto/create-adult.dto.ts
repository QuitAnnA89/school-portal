import { IsEmail, IsIn } from 'class-validator';
import {
  ADULT_ROLES,
  NormalizeIdentifier,
  type AdultRole,
} from '../utils/index.js';
import { CreateUserDto } from './create-user.dto.js';

export class CreateAdultDto extends CreateUserDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;

  @IsIn(ADULT_ROLES)
  role: AdultRole;
}
