import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsBoolean, IsInt, IsString, Matches, Max, Min } from 'class-validator';
import { BellClassesDto } from './bell-classes.dto.js';

export class ShortenBellTimesDto extends BellClassesDto {
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  date: string;

  @IsInt()
  @Min(1)
  @Max(1439)
  lessonMinutes: number;

  @IsBoolean()
  keepLunchTime: boolean;
}
