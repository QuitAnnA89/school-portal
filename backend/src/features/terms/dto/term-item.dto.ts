import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

export class TermItemDto {
  @IsInt()
  @Min(1)
  @Max(3)
  number: number;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  endDate: string;
}
