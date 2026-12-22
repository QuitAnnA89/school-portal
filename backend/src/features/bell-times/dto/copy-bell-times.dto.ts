import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import {
  SCHOOL_WEEKDAYS,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { BellClassesDto } from './bell-classes.dto.js';

export class CopyBellTimesDto extends BellClassesDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  sourceId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SCHOOL_WEEKDAYS.length)
  @ArrayUnique()
  @IsIn(SCHOOL_WEEKDAYS, { each: true })
  weekdays: Weekday[];

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  effectiveFrom: string;
}
