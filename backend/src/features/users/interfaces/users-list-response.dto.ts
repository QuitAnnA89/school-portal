import type { ResponseUser } from './user-response.dto.js';

export interface UsersListResponse {
  items: ResponseUser[];
  total: number;
  page: number;
  limit: number;
}
