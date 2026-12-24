import { IsEmail } from 'class-validator';
import { NormalizeIdentifier } from '../utils/index.js';
import { UserNameDto } from './user-name.dto.js';

export class NewDeputyUserDto extends UserNameDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;
}
