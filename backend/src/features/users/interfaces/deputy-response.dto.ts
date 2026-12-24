import type { AdultUserResponse } from './adult-user-response.dto.js';

export class DeputyResponse<Id extends string | null = string> {
  previous: AdultUserResponse | null;
  successor: AdultUserResponse<Id>;
  startDate: string | null;
  endDate: string | null;
}
