import type { Role } from '@/infrastructure/db/schema/index.js';
import type { StaffRehireRole } from '../dto/index.js';

export class StaffRehireResponse {
  id: string;
  dismissalId: string;
  userId: string;
  rehiredBy: string;
  rehiredAt: Date;
  grantedRoles: StaffRehireRole[];
  roles: Role[];
}
