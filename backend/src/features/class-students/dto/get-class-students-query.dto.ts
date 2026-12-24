import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsString, Matches } from 'class-validator';

export class GetClassStudentsQueryDto {
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  date: string;
}
