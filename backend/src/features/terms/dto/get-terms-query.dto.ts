import { DecimalId } from '@/common/decorators/decimal-id.decorator.js';

export class GetTermsQueryDto {
  @DecimalId()
  academicYearId: number;
}
