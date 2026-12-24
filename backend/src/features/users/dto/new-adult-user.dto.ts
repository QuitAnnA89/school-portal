import { IsEmail } from 'class-validator';
import { NormalizeIdentifier } from '../utils/index.js';
import { UserNameDto } from './user-name.dto.js';

export class NewAdultUserDto extends UserNameDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;
}
