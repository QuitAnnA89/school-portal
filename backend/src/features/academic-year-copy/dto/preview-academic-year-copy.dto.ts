import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { TermItemDto } from '@/features/terms/dto/index.js';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SchoolBreakDatesDto } from './school-break-dates.dto.js';

export class PreviewAcademicYearCopyDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  sourceYearId: number;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsIn(['merge', 'replace'])
  mode?: 'merge' | 'replace';

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(11)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(11, { each: true })
  classNumbers?: number[];

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  classes?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  subjects?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  teachers?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Equals(false)
  homeroomTeachers?: false;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  bellTimes?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  bellTimesDate?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  terms?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(3)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TermItemDto)
  termDates?: TermItemDto[];

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  schoolBreaks?: boolean;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(366)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SchoolBreakDatesDto)
  schoolBreakDates?: SchoolBreakDatesDto[];
}
