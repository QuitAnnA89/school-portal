import type { Role } from '@/infrastructure/db/schema/index.js';
import { hasSchoolWriteRole } from './school-write-access.js';

export function getClassAssignmentError(
  roles: { role: Role }[],
  teacherId: string | null | undefined,
) {
  if (!hasSchoolWriteRole(roles)) {
    return 'forbidden' as const;
  }
  if (teacherId != null && !roles.some(({ role }) => role === 'teacher')) {
    return 'teacher-not-found' as const;
  }
}
