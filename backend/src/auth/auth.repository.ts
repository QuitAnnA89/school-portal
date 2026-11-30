import { DB, type Database } from '@/infrastructure/db/db.module.js';
import {
  refresh_tokens,
  type NewRefreshToken,
  type RefreshToken,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';

@Injectable()
export class AuthRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async createRefreshToken(data: NewRefreshToken): Promise<void> {
    await this.db.insert(refresh_tokens).values(data);
  }

  async revokeRefreshToken(tokenHash: string): Promise<string | undefined> {
    const rows = await this.db
      .update(refresh_tokens)
      .set({ revoked_at: sql`now()` })
      .where(
        and(
          eq(refresh_tokens.token_hash, tokenHash),
          isNull(refresh_tokens.revoked_at),
          gt(refresh_tokens.expires_at, sql`now()`),
        ),
      )
      .returning({ userId: refresh_tokens.user_id });
    return rows.at(0)?.userId;
  }

  async findRefreshTokenByHash(
    tokenHash: string,
  ): Promise<RefreshToken | undefined> {
    const rows = await this.db
      .select()
      .from(refresh_tokens)
      .where(eq(refresh_tokens.token_hash, tokenHash));
    return rows.at(0);
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    await this.db
      .update(refresh_tokens)
      .set({ revoked_at: sql`now()` })
      .where(
        and(
          eq(refresh_tokens.user_id, userId),
          isNull(refresh_tokens.revoked_at),
        ),
      );
  }
  async deleteExpiredRefreshTokens(): Promise<number> {
    const result = await this.db
      .delete(refresh_tokens)
      .where(lt(refresh_tokens.expires_at, sql`now()`));
    return result.rowCount ?? 0;
  }
}
