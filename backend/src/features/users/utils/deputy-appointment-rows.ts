import { sql } from 'drizzle-orm';

export function deputyAppointmentRows(
  userId: string,
  actorId: string,
  startDate: string | null = null,
  endDate: string | null = null,
  previousUserId?: string,
) {
  const term = { start_date: startDate, end_date: endDate };
  const createdAt = sql`statement_timestamp()`;
  return {
    role: { user_id: userId, role: 'deputy' as const, ...term },
    renewedTerm: { ...term, created_at: createdAt },
    history: {
      user_id: userId,
      actor_id: actorId,
      previous_user_id: previousUserId,
      ...term,
      created_at: createdAt,
    },
  };
}
