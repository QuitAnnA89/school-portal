import type { ResponseUser } from '@/features/users/interfaces/index.js';

export interface AccountBlockListItemResponse {
  id: string;
  user: ResponseUser;
  blockedBy: string;
  blockedAt: Date;
}
