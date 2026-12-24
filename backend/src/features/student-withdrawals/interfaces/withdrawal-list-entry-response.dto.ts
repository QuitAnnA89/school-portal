import type { WithdrawalResponse } from './withdrawal-response.dto.js';

export interface WithdrawalListEntryResponse extends WithdrawalResponse {
  name: string;
  lastName: string;
  middleName: string | null;
}
