import { ShortName } from '@/common/decorators/index.js';
import {
  schoolBreakTypeEnum,
  type SchoolBreakType,
} from '@/infrastructure/db/schema/index.js';
import { IsIn, IsInt, IsString, Matches, Max, Min } from 'class-validator';
import { CALENDAR_DATE_PATTERN } from '../utils/index.js';

export class CreateSchoolBreakDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  academicYearId: number;

  @IsIn(schoolBreakTypeEnum.enumValues)
  type: SchoolBreakType;

  @ShortName()
  name: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  endDate: string;
}
