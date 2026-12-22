import { DecimalId } from '@/common/decorators/index.js';
import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

export class GetBellTimesQueryDto {
  @DecimalId()
  academicYearId: number;

  @ValidateIf(
    (_object: GetBellTimesQueryDto, value: unknown) => value !== undefined,
  )
  @IsUUID()
  classId?: string;

  @ValidateIf(
    (_object: GetBellTimesQueryDto, value: unknown) => value !== undefined,
  )
  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  date?: string;
}
