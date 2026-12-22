import { DecimalId } from '@/common/decorators/index.js';

export class GetSchoolBreaksQueryDto {
  @DecimalId()
  academicYearId: number;
}
