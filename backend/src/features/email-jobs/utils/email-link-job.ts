import type {
  email_verification_tokens,
  password_reset_tokens,
} from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

export function emailLinkJobDateFields(
  tokens: typeof email_verification_tokens | typeof password_reset_tokens,
) {
  // Текстовое представление сохраняет микросекунды PostgreSQL.
  return {
    createdAt: sql<string>`${tokens.created_at}::text`,
    expiresAt: sql<string>`${tokens.expires_at}::text`,
  };
}

export function emailLinkJobDates({
  createdAt,
  expiresAt,
}: {
  createdAt: string;
  expiresAt: string;
}) {
  return {
    created_at: sql`${createdAt}::timestamptz`,
    expires_at: sql`${expiresAt}::timestamptz`,
    next_attempt_at: sql`statement_timestamp()`,
  };
}
