import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { BellDayDto } from './bell-day.dto.js';

export class SaveBellTimesDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  academicYearId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(55)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BellDayDto)
  days: BellDayDto[];
}
