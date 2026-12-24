import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { Type } from 'class-transformer';
import {
  IsObject,
  IsUUID,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { NewDeputyUserDto } from './new-deputy-user.dto.js';

export class PreviewDeputyDto {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsUUID()
  userId?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => NewDeputyUserDto)
  newUser?: NewDeputyUserDto;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsUUID()
  previousUserId?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Matches(CALENDAR_DATE_PATTERN)
  startDate?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Matches(CALENDAR_DATE_PATTERN)
  endDate?: string;
}
