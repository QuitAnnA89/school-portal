import { email_verification_tokens as tokens } from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

export function revokeEmailVerifications(userId: string) {
  return sql`
    UPDATE ${tokens} SET revoked_at = statement_timestamp()
    WHERE ${tokens.user_id} = ${userId}
      AND ${tokens.used_at} IS NULL AND ${tokens.revoked_at} IS NULL
  `;
}
