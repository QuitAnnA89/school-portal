import { IsEmail, IsIn } from 'class-validator';
import { NormalizeIdentifier } from '../utils/index.js';
import { CreateUserDto } from './create-user.dto.js';

export class CreateAdultDto extends CreateUserDto {
  @NormalizeIdentifier()
  @IsEmail()
  email: string;

  @IsIn(['parent', 'teacher'])
  role: 'parent' | 'teacher';
}
