import { DecimalId } from '@/common/decorators/index.js';

export class GetTermsQueryDto {
  @DecimalId()
  academicYearId: number;
}
