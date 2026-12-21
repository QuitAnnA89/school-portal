import {
  schoolBreakTypeEnum,
  type SchoolBreakType,
} from '@/infrastructure/db/schema/index.js';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { CALENDAR_DATE_PATTERN } from '../utils/index.js';

export class CreateSchoolBreakDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  academicYearId: number;

  @IsIn(schoolBreakTypeEnum.enumValues)
  type: SchoolBreakType;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  name: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  startDate: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  endDate: string;
}
