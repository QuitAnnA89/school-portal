import { DecimalId } from '@/common/decorators/index.js';

export class GetClassesQueryDto {
  @DecimalId()
  academicYearId: number;
}
