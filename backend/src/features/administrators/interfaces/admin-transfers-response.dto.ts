import type { AdminTransferItemResponse } from './admin-transfer-item-response.dto.js';

export class AdminTransfersResponse {
  items: AdminTransferItemResponse[];
  total: number;
  page: number;
  limit: number;
}
