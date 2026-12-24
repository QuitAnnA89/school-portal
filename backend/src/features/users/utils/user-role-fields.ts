import { type Role, users_roles } from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

export const userRoleFields = {
  user_id: users_roles.user_id,
  role: users_roles.role,
};

// После LEFT JOIN у бывшего завуча может не остаться действующих ролей.
export const orderedUserRoles = sql<Role[]>`coalesce(
  array_agg(${users_roles.role}::text ORDER BY ${users_roles.role})
    FILTER (WHERE ${users_roles.role} IS NOT NULL), ARRAY[]::text[]
)`;
