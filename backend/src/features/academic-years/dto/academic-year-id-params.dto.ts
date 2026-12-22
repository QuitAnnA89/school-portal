import { DecimalId } from '@/common/decorators/index.js';

export class AcademicYearIdParamsDto {
  @DecimalId()
  id: number;
}
