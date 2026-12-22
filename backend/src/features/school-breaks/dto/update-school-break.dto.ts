import { ShortName } from '@/common/decorators/index.js';
import {
  schoolBreakTypeEnum,
  type SchoolBreakType,
} from '@/infrastructure/db/schema/index.js';
import { IsIn, IsString, Matches, ValidateIf } from 'class-validator';
import { CALENDAR_DATE_PATTERN } from '../utils/index.js';

export class UpdateSchoolBreakDto {
  @ValidateIf(
    (_object: UpdateSchoolBreakDto, value: unknown) => value !== undefined,
  )
  @IsIn(schoolBreakTypeEnum.enumValues)
  type?: SchoolBreakType;

  @ValidateIf(
    (_object: UpdateSchoolBreakDto, value: unknown) => value !== undefined,
  )
  @ShortName()
  name?: string;

  @ValidateIf(
    (_object: UpdateSchoolBreakDto, value: unknown) => value !== undefined,
  )
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate?: string;

  @ValidateIf(
    (_object: UpdateSchoolBreakDto, value: unknown) => value !== undefined,
  )
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  endDate?: string;
}
