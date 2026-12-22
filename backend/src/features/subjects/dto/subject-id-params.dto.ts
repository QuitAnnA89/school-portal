import { DecimalId } from '@/common/decorators/index.js';

export class SubjectIdParamsDto {
  @DecimalId()
  id: number;
}
