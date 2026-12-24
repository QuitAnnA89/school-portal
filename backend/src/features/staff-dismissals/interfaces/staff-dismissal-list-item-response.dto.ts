import type { AdultUserResponse } from '@/features/users/interfaces/index.js';
import type { StaffRehireRole } from '../dto/index.js';

export class StaffDismissalListItemResponse {
  id: string;
  user: AdultUserResponse;
  dismissedAt: Date;
  removedRoles: StaffRehireRole[];
  loginBlocked: boolean;
}
