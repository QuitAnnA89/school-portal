import { type Role } from '@/infrastructure/db/schema/index.js';

export interface ResponseUser {
  id: string;
  email: string;
  name: string;
  middleName: string | null;
  lastName: string;
  roles: Role[];
}
