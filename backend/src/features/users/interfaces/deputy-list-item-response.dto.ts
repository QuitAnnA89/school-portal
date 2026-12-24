import type { DeputyUserResponse } from './deputy-user-response.dto.js';

export class DeputyListItemResponse {
  user: DeputyUserResponse;
  status: 'permanent' | 'scheduled' | 'temporary' | 'former';
  startDate: string | null;
  endDate: string | null;
}
