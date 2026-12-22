import type {
  AcademicYearStatus,
  Role,
} from '@/infrastructure/db/schema/index.js';

export function canViewAcademicYear(
  status: AcademicYearStatus,
  roles: readonly Role[],
): boolean {
  return (
    status === 'current' ||
    roles.includes('director') ||
    roles.includes('deputy')
  );
}
