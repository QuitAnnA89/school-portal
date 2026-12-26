import { refresh_tokens, sessions } from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

// Сначала блокируем учётную запись в репозитории вызывающего модуля.
export function lockUserSessions(
  userId: string,
  additionalSession?: { userId: string; sessionId: string },
) {
  const additionalFilter =
    additionalSession === undefined
      ? sql.empty()
      : sql`OR (${sessions.user_id} = ${additionalSession.userId} AND ${sessions.id} = ${additionalSession.sessionId})`;
  return sql`
    SELECT ${sessions.id} FROM ${sessions}
    WHERE ${sessions.user_id} = ${userId} ${additionalFilter}
    ORDER BY ${sessions.id} FOR UPDATE
  `;
}

// Отдельный запрос видит новый refresh-токен, если ротация успела
// завершиться, пока мы ждали блокировку сеанса.
export function revokeUserSessions(userId: string) {
  return sql`
    WITH revoked AS (
      UPDATE ${sessions} SET revoked_at = greatest(${sessions.created_at}, statement_timestamp())
      WHERE ${sessions.user_id} = ${userId} AND ${sessions.revoked_at} IS NULL
    )
    UPDATE ${refresh_tokens} SET revoked_at = statement_timestamp()
    FROM ${sessions}
    WHERE ${sessions.user_id} = ${userId}
      AND ${refresh_tokens.session_id} = ${sessions.id}
      AND ${refresh_tokens.revoked_at} IS NULL
  `;
}
