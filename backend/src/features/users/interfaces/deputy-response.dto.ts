import type { DeputyUserResponse } from './deputy-user-response.dto.js';

export class DeputyResponse<Id extends string | null = string> {
  previous: DeputyUserResponse | null;
  successor: DeputyUserResponse<Id>;
  startDate: string | null;
  endDate: string | null;
}
