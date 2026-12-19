import { DecimalId } from '@/common/decorators/decimal-id.decorator.js';

export class GetClassesQueryDto {
  @DecimalId()
  academicYearId: number;
}
