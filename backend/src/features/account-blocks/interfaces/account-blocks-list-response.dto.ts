import type { AccountBlockListItemResponse } from './account-block-list-item-response.dto.js';

export interface AccountBlocksListResponse {
  items: AccountBlockListItemResponse[];
  total: number;
  page: number;
  limit: number;
}
