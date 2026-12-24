import type { Role } from '@/infrastructure/db/schema/index.js';

export class AdultUserResponse<Id extends string | null = string> {
  id: Id;
  email: string;
  name: string;
  lastName: string;
  middleName: string | null;
  roles: Role[];
}
