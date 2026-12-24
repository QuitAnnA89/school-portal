import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsString, IsUUID, Matches } from 'class-validator';

export class ReadmitStudentDto {
  @IsUUID()
  classId: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;
}
