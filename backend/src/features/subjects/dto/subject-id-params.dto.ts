import { DecimalId } from '@/common/decorators/decimal-id.decorator.js';

export class SubjectIdParamsDto {
  @DecimalId()
  id: number;
}
