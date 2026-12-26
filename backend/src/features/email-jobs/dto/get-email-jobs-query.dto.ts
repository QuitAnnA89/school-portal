import { PositiveIntParam } from '@/common/decorators/index.js';
import {
  emailJobStatusEnum,
  type EmailJob,
} from '@/infrastructure/db/schema/index.js';
import { IsIn, ValidateIf } from 'class-validator';

export class GetEmailJobsQueryDto {
  @ValidateIf(
    (_dto: GetEmailJobsQueryDto, value: unknown) => value !== undefined,
  )
  @IsIn(emailJobStatusEnum.enumValues)
  status?: EmailJob['status'];

  @PositiveIntParam()
  page = 1;

  @PositiveIntParam(100)
  limit = 20;
}
