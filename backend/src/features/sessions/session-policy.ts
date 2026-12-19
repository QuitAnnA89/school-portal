import type { RefreshToken } from '@/infrastructure/db/schema/index.js';
import type { SessionLifetime } from './interfaces/index.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
const REUSE_WINDOW_MS = 5 * 1000;

export function isSessionActive(session: SessionLifetime, now: Date): boolean {
  return (
    session.revoked_at === null &&
    session.expires_at.getTime() > now.getTime() &&
    session.last_activity_at.getTime() + SESSION_IDLE_TIMEOUT_MS > now.getTime()
  );
}

export function classifyRefreshToken(
  token: Pick<RefreshToken, 'revoked_at' | 'expires_at'>,
  now: Date,
): 'active' | 'expired' | 'reuse-conflict' | 'revoked' {
  if (token.expires_at.getTime() <= now.getTime()) {
    return 'expired';
  }
  if (token.revoked_at === null) {
    return 'active';
  }
  if (now.getTime() - token.revoked_at.getTime() < REUSE_WINDOW_MS) {
    return 'reuse-conflict';
  }
  return 'revoked';
}
