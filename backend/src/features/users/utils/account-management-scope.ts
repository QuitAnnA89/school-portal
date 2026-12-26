import type { Role } from '@/infrastructure/db/schema/index.js';

export function getAccountManagementScope(roles: Role[]): 'all' | Role[] {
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

export function canManageAccountRoles(scope: 'all' | Role[], roles: Role[]) {
  return (
    scope === 'all' ||
    (roles.length > 0 && roles.every((role) => scope.includes(role)))
  );
}
