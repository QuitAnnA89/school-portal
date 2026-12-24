import { PositiveIntParam } from '@/common/decorators/index.js';

export class GetAdminTransfersQueryDto {
  @PositiveIntParam()
  page = 1;

  @PositiveIntParam(100)
  limit = 20;
}
