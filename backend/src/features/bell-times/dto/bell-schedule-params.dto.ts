import { DecimalId } from '@/common/decorators/index.js';

export class BellScheduleParamsDto {
  @DecimalId()
  id: number;
}
