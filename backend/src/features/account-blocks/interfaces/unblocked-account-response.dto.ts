import type { AccountBlockResponse } from './account-block-response.dto.js';

export interface UnblockedAccountResponse extends AccountBlockResponse {
  unblockedBy: string;
  unblockedAt: Date;
}
