import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsUUID, Matches, ValidateIf } from 'class-validator';
import { AdultSelectionDto } from './adult-selection.dto.js';

export class PreviewDeputyDto extends AdultSelectionDto {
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
