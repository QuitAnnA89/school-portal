import { password_reset_tokens as tokens } from '@/infrastructure/db/schema/index.js';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';

function unclosedPasswordResetCondition() {
  return and(isNull(tokens.used_at), isNull(tokens.revoked_at));
}

export function openPasswordResetCondition() {
  return and(
    unclosedPasswordResetCondition(),
    gt(tokens.expires_at, sql`statement_timestamp()`),
  );
}

export function revokePasswordResets(userId: string) {
  return sql`
    UPDATE ${tokens} SET revoked_at = statement_timestamp()
    WHERE ${and(eq(tokens.user_id, userId), unclosedPasswordResetCondition())}
  `;
}
