import { DecimalId } from '@/common/decorators/index.js';

export class SchoolBreakIdParamsDto {
  @DecimalId()
  id: number;
}
