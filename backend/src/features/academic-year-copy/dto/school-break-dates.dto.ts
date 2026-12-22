import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

export class SchoolBreakDatesDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  id: number;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  endDate: string;
}
