import { sessions } from '@/infrastructure/db/schema/index.js';

export const lifetimeFields = {
  revoked_at: sessions.revoked_at,
  expires_at: sessions.expires_at,
  last_activity_at: sessions.last_activity_at,
};
