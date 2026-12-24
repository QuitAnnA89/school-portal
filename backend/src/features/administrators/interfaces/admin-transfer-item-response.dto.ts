import type { AdultUserResponse } from '@/features/users/interfaces/index.js';

export class AdminTransferItemResponse {
  id: string;
  createdAt: Date;
  sender: AdultUserResponse;
  recipient: AdultUserResponse;
}
