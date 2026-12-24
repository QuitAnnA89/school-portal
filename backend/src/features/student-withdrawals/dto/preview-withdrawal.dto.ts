import { CALENDAR_DATE_PATTERN } from '@/features/school-breaks/utils/index.js';
import { IsString, IsUUID, Matches } from 'class-validator';

export class PreviewWithdrawalDto {
  @IsUUID()
  studentId: string;

  @IsString()
  @Matches(CALENDAR_DATE_PATTERN)
  withdrawalDate: string;
}
