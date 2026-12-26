import { users } from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, ne, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

export function isEmailOccupiedCondition(
  email: string | SQLWrapper,
  userId: string | SQLWrapper,
) {
  const owner = alias(users, 'email_owner');
  return exists(
    new QueryBuilder()
      .select({ id: owner.id })
      .from(owner)
      .where(and(eq(owner.email, email), ne(owner.id, userId))),
  );
}
