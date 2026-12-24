import type { AdminChangeAction } from '@/infrastructure/db/schema/index.js';

export class AdminChangeResponse {
  id: string;
  action: AdminChangeAction;
  senderId: string;
  recipientId: string;
  createdAt: Date;
  acceptedAt: Date | null;
  cancelledAt: Date | null;
}
