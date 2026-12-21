import { OptionalIdArray } from '@/common/decorators/index.js';
import { Transform } from 'class-transformer';
import { IsString, Length, ValidateIf } from 'class-validator';

export class UpdateSubjectDto {
  @ValidateIf(
    (_object: UpdateSubjectDto, value: unknown) => value !== undefined,
  )
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  name?: string;

  @OptionalIdArray()
  additionalGradeTypeIds?: number[];
}
