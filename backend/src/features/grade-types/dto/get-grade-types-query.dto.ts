import { DecimalId } from '@/common/decorators/index.js';
import { IsIn, ValidateIf } from 'class-validator';

export class GetGradeTypesQueryDto {
  @ValidateIf(
    (_object: GetGradeTypesQueryDto, value: unknown) => value !== undefined,
  )
  @DecimalId()
  subjectId?: number;

  @IsIn(['true', 'false'])
  additionalOnly: 'true' | 'false' = 'false';
}
