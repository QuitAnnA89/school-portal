import {
  bellBlockTypeEnum,
  type BellBlockType,
} from '@/infrastructure/db/schema/index.js';
import { IsIn, IsString, Matches } from 'class-validator';

const CLOCK_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class BellBlockDto {
  @IsIn(bellBlockTypeEnum.enumValues)
  type: BellBlockType;

  @IsString()
  @Matches(CLOCK_TIME_PATTERN)
  startTime: string;

  @IsString()
  @Matches(CLOCK_TIME_PATTERN)
  endTime: string;
}
