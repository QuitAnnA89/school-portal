import type { Role } from '@/infrastructure/db/schema/index.js';

export function getAccountBlockScope(roles: Role[]): 'all' | Role[] {
  if (roles.includes('admin')) {
    return 'all';
  }
  if (roles.includes('director')) {
    return ['student', 'parent', 'teacher', 'deputy'];
  }
  if (roles.includes('deputy')) {
    return ['student', 'parent', 'teacher'];
  }
  return [];
}
