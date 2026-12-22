import { OptionalIdArray, ShortName } from '@/common/decorators/index.js';
import { ValidateIf } from 'class-validator';

export class UpdateSubjectDto {
  @ValidateIf(
    (_object: UpdateSubjectDto, value: unknown) => value !== undefined,
  )
  @ShortName()
  name?: string;

  @OptionalIdArray()
  additionalGradeTypeIds?: number[];
}
