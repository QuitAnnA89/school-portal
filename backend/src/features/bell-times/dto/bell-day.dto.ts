import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import {
  weekdaysEnum,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { BellBlockDto } from './bell-block.dto.js';

export class BellDayDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID()
  classId: string;

  @IsIn(weekdaysEnum.enumValues.slice(0, 5))
  weekday: Weekday;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  effectiveFrom: string;

  @ValidateIf((_object: BellDayDto, value: unknown) => value !== undefined)
  @IsBoolean()
  oneOff?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BellBlockDto)
  blocks: BellBlockDto[];
}
