import { DB, type Database } from '@/infrastructure/db/db.module.js';
import { refresh_tokens, sessions } from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type {
  CreateSessionInput,
  CreateSessionResult,
  RefreshTokenOwner,
  RotateResult,
  SessionTransaction,
} from './interfaces/index.js';
import { lifetimeFields } from './session-lifetime-fields.js';
import {
  classifyRefreshToken,
  isSessionActive,
  SESSION_IDLE_TIMEOUT_MS,
} from './session-policy.js';

@Injectable()
export class SessionsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async createSession(data: CreateSessionInput): Promise<CreateSessionResult> {
    return this.db.transaction(async (tx) => {
      const [session] = await tx
        .insert(sessions)
        .values({
          user_id: data.user_id,
          remember_me: data.remember_me,
          created_at: data.created_at,
          last_activity_at: data.created_at,
          expires_at: data.expires_at,
        })
        .returning({ id: sessions.id, expires_at: sessions.expires_at });

      await tx.insert(refresh_tokens).values({
        session_id: session.id,
        token_hash: data.token_hash,
        expires_at: data.expires_at,
        created_at: data.created_at,
      });
      return session;
    });
  }

  async findSessionLifetime(sessionId: string, userId: string) {
    const rows = await this.db
      .select(lifetimeFields)
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.user_id, userId)));
    return rows.at(0);
  }

  async findRefreshTokenOwner(
    tokenHash: string,
  ): Promise<RefreshTokenOwner | undefined> {
    const rows = await this.db
      .select({ userId: sessions.user_id, sessionId: sessions.id })
      .from(refresh_tokens)
      .innerJoin(sessions, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(refresh_tokens.token_hash, tokenHash));
    return rows.at(0);
  }

  async rotateRefreshToken(
    tokenHash: string,
    newTokenHash: string,
  ): Promise<RotateResult> {
    return this.db.transaction(async (tx) => {
      const session = await this.lockSessionByToken(tx, tokenHash);
      if (!session) {
        return { status: 'relogin' } as const;
      }

      const token = await this.findToken(tx, session.id, tokenHash);
      const now = new Date();
      if (!token || !isSessionActive(session, now)) {
        return { status: 'relogin' } as const;
      }

      switch (classifyRefreshToken(token, now)) {
        case 'expired':
          return { status: 'relogin' } as const;
        case 'reuse-conflict':
          return { status: 'reuse-conflict' } as const;
        case 'revoked':
          await this.revokeSessions(tx, [session.id], now);
          return { status: 'relogin' } as const;
        case 'active':
          await this.replaceToken(tx, session, newTokenHash, now);
          return {
            status: 'rotated',
            sessionId: session.id,
            userId: session.user_id,
            rememberMe: session.remember_me,
            expiresAt: session.expires_at,
          } as const;
      }
    });
  }

  async markActivity(userId: string, sessionId: string): Promise<void> {
    return this.db.transaction(async (tx) => {
      const [session] = await tx
        .select(lifetimeFields)
        .from(sessions)
        .where(and(eq(sessions.id, sessionId), eq(sessions.user_id, userId)))
        .for('update');

      const now = new Date();
      if (!session || !isSessionActive(session, now)) {
        return;
      }
      await tx
        .update(sessions)
        .set({ last_activity_at: now })
        .where(eq(sessions.id, sessionId));
    });
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    return this.db.transaction(async (tx) => {
      const session = await this.lockSessionByToken(tx, tokenHash);
      if (session && session.revoked_at === null) {
        await this.revokeSessions(tx, [session.id], new Date());
      }
    });
  }

  async revokeAllForOwner(
    userId: string,
    sessionId: string,
    tokenHash?: string,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const ownedSessions = await tx
        .select({ id: sessions.id, ...lifetimeFields })
        .from(sessions)
        .where(and(eq(sessions.user_id, userId), isNull(sessions.revoked_at)))
        .orderBy(sessions.id)
        .for('update');

      const now = new Date();
      const current = ownedSessions.find((session) => session.id === sessionId);
      if (!current || !isSessionActive(current, now)) {
        return false;
      }

      if (tokenHash !== undefined) {
        const token = await this.findToken(tx, sessionId, tokenHash);
        if (!token || token.expires_at <= now) {
          return false;
        }
      }

      const ids = ownedSessions.map((session) => session.id);
      await this.revokeSessions(tx, ids, now);
      return true;
    });
  }

  async cleanup(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const deletedSessions = await tx
        .delete(sessions)
        .where(
          or(
            isNotNull(sessions.revoked_at),
            lte(sessions.expires_at, now),
            lte(
              sessions.last_activity_at,
              new Date(now.getTime() - SESSION_IDLE_TIMEOUT_MS),
            ),
          ),
        );
      const deletedTokens = await tx
        .delete(refresh_tokens)
        .where(lte(refresh_tokens.expires_at, now));
      return (deletedSessions.rowCount ?? 0) + (deletedTokens.rowCount ?? 0);
    });
  }

  private async lockSessionByToken(tx: SessionTransaction, tokenHash: string) {
    const rows = await tx
      .select({
        id: sessions.id,
        user_id: sessions.user_id,
        remember_me: sessions.remember_me,
        ...lifetimeFields,
      })
      .from(refresh_tokens)
      .innerJoin(sessions, eq(refresh_tokens.session_id, sessions.id))
      .where(eq(refresh_tokens.token_hash, tokenHash))
      .for('update', { of: sessions });
    return rows.at(0);
  }

  private async findToken(
    tx: SessionTransaction,
    sessionId: string,
    tokenHash: string,
  ) {
    const rows = await tx
      .select({
        expires_at: refresh_tokens.expires_at,
        revoked_at: refresh_tokens.revoked_at,
      })
      .from(refresh_tokens)
      .where(
        and(
          eq(refresh_tokens.session_id, sessionId),
          eq(refresh_tokens.token_hash, tokenHash),
        ),
      );
    return rows.at(0);
  }

  private async replaceToken(
    tx: SessionTransaction,
    session: CreateSessionResult,
    newTokenHash: string,
    now: Date,
  ) {
    await tx
      .update(refresh_tokens)
      .set({ revoked_at: now })
      .where(
        and(
          eq(refresh_tokens.session_id, session.id),
          isNull(refresh_tokens.revoked_at),
        ),
      );
    await tx.insert(refresh_tokens).values({
      session_id: session.id,
      token_hash: newTokenHash,
      expires_at: session.expires_at,
      created_at: now,
    });
  }

  private async revokeSessions(
    tx: SessionTransaction,
    ids: string[],
    now: Date,
  ) {
    await tx
      .update(sessions)
      .set({ revoked_at: now })
      .where(inArray(sessions.id, ids));
    await tx
      .update(refresh_tokens)
      .set({ revoked_at: now })
      .where(
        and(
          inArray(refresh_tokens.session_id, ids),
          isNull(refresh_tokens.revoked_at),
        ),
      );
  }
}
