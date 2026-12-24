import { users } from '@/infrastructure/db/schema/index.js';
import { inArray } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function userRowsForLock(
  userIds: string[],
  mode: 'share' | 'update' = 'share',
) {
  return new QueryBuilder()
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, userIds))
    .orderBy(users.id)
    .for(mode);
}
