import type { Database } from '@/infrastructure/db/index.js';
import {
  password_changes,
  refresh_tokens,
  sessions,
  users,
} from '@/infrastructure/db/schema/index.js';
import { eq, inArray } from 'drizzle-orm';
import { expect } from 'vitest';

export const getPassword = (db: Database, userId: string) =>
  db
    .select({
      hash: users.password_hash,
      isTemporary: users.password_is_temporary,
    })
    .from(users)
    .where(eq(users.id, userId));

export const getPasswordHistory = (db: Database, userId: string) =>
  db
    .select({
      id: password_changes.id,
      user_id: password_changes.user_id,
      changed_by: password_changes.changed_by,
      changed_at: password_changes.changed_at,
    })
    .from(password_changes)
    .where(eq(password_changes.user_id, userId))
    .orderBy(password_changes.changed_at, password_changes.id);

export const getSignIns = (db: Database, ...userIds: string[]) =>
  db
    .select({
      sessionId: sessions.id,
      sessionRevokedAt: sessions.revoked_at,
      refreshId: refresh_tokens.id,
      refreshRevokedAt: refresh_tokens.revoked_at,
    })
    .from(sessions)
    .leftJoin(refresh_tokens, eq(refresh_tokens.session_id, sessions.id))
    .where(inArray(sessions.user_id, userIds))
    .orderBy(sessions.id, refresh_tokens.id);

export const revokedSignIns = (
  signIns: Awaited<ReturnType<typeof getSignIns>>,
) =>
  signIns.map((entry) => ({
    ...entry,
    sessionRevokedAt: expect.any(Date),
    refreshRevokedAt: expect.any(Date),
  }));

export const getPasswordState = (db: Database, userId: string) =>
  Promise.all([
    getPassword(db, userId),
    getPasswordHistory(db, userId),
    getSignIns(db, userId),
  ]);
