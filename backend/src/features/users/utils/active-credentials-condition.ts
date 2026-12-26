import { users } from '@/infrastructure/db/schema/index.js';
import { and, eq } from 'drizzle-orm';
import { activeRoleCondition } from './active-role-condition.js';
import { loginAllowedCondition } from './active-user-condition.js';

// Условие применяется в запросе с JOIN users_roles по пользователю.
export function activeCredentialsCondition(
  userId: string,
  passwordHash: string,
) {
  return and(
    eq(users.id, userId),
    eq(users.password_hash, passwordHash),
    loginAllowedCondition(),
    activeRoleCondition(),
  );
}
