import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsString, IsUUID, Matches } from 'class-validator';
import { STUDENT_LOGIN_PATTERN } from '../utils/index.js';
import { CreateUserDto } from './create-user.dto.js';

export class CreateStudentDto extends CreateUserDto {
  @Matches(STUDENT_LOGIN_PATTERN)
  login: string;

  @IsUUID()
  classId: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;
}
