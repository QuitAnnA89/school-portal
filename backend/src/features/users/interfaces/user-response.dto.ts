import { type Role } from '@/infrastructure/db/schema/index.js';

export interface ResponseUser {
  id: string;
  email: string | null;
  login: string | null;
  name: string;
  middleName: string | null;
  lastName: string;
  roles: Role[];
}
