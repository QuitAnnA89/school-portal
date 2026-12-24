import { UserSearchQueryDto } from '@/features/users/dto/index.js';
import { IsIn, ValidateIf } from 'class-validator';
import {
  STUDENT_ARCHIVE_STATUSES,
  type StudentArchiveStatus,
} from '../interfaces/index.js';

export class GetStudentArchiveQueryDto extends UserSearchQueryDto {
  @ValidateIf(
    (_object: GetStudentArchiveQueryDto, value: unknown) => value !== undefined,
  )
  @IsIn(STUDENT_ARCHIVE_STATUSES)
  status?: StudentArchiveStatus;
}
