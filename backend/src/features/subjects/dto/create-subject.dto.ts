import { OptionalIdArray, ShortName } from '@/common/decorators/index.js';

export class CreateSubjectDto {
  @ShortName()
  name: string;

  @OptionalIdArray()
  additionalGradeTypeIds?: number[];
}
