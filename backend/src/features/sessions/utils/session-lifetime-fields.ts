import { sessions } from '@/infrastructure/db/schema/index.js';

export const sessionLifetimeFields = {
  revoked_at: sessions.revoked_at,
  expires_at: sessions.expires_at,
};
