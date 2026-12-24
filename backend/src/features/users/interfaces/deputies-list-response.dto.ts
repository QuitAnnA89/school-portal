import type { DeputyListItemResponse } from './deputy-list-item-response.dto.js';

export class DeputiesListResponse {
  items: DeputyListItemResponse[];
  total: number;
  page: number;
  limit: number;
}
