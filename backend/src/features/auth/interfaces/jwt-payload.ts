import { type Role } from '@/infrastructure/db/schema/index.js';

export interface JwtPayload {
  sub: string;
  roles: Role[];
  sid: string;
}
