import { Matches } from 'class-validator';
import { STUDENT_LOGIN_PATTERN } from '../utils/index.js';
import { CreateUserDto } from './create-user.dto.js';

export class CreateStudentDto extends CreateUserDto {
  @Matches(STUDENT_LOGIN_PATTERN)
  login: string;
}
