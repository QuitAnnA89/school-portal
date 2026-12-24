import type { Role } from '@/infrastructure/db/schema/index.js';

export class StaffDismissalResponse {
  id: string;
  userId: string;
  dismissedBy: string;
  dismissedAt: Date;
  removedRoles: Role[];
  remainingRoles: Role[];
}
