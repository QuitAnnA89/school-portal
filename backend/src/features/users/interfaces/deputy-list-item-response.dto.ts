import type { AdultUserResponse } from './adult-user-response.dto.js';

export class DeputyListItemResponse {
  user: AdultUserResponse;
  status: 'permanent' | 'scheduled' | 'temporary' | 'former';
  startDate: string | null;
  endDate: string | null;
}
