import type { StaffDismissalListItemResponse } from './staff-dismissal-list-item-response.dto.js';

export class StaffDismissalsListResponse {
  items: StaffDismissalListItemResponse[];
  total: number;
  page: number;
  limit: number;
}
