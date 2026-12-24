import { users_roles } from '@/infrastructure/db/schema/index.js';
import { isNull, or, sql } from 'drizzle-orm';

export function schoolToday(at = sql`statement_timestamp()`) {
  // После ожидания блокировки проверяем дату на момент запроса.
  return sql<string>`(${at} AT TIME ZONE 'Europe/Moscow')::date`;
}

export function activeRoleCondition(today = schoolToday()) {
  return or(
    isNull(users_roles.start_date),
    sql`${today} BETWEEN ${users_roles.start_date} AND ${users_roles.end_date}`,
  );
}
