import { validateAcademicYearDate } from '@/features/academic-years/utils/index.js';
import type { AcademicYear, Role } from '@/infrastructure/db/schema/index.js';
import { ConflictException, ForbiddenException } from '@nestjs/common';

export const CLASS_ROSTER_MANAGERS = ['deputy', 'director'] as const;
export const CLASS_ENROLLMENT_ROLES = [
  ...CLASS_ROSTER_MANAGERS,
  'admin',
] as const;

export function validateEnrollment(
  year: Pick<AcademicYear, 'status' | 'start_year'>,
  actorRoles: readonly Role[],
  startDate: string,
): string {
  const allowedRoles =
    year.status === 'current' ? CLASS_ENROLLMENT_ROLES : CLASS_ROSTER_MANAGERS;
  if (!allowedRoles.some((role) => actorRoles.includes(role))) {
    throw new ForbiddenException('Forbidden resource');
  }
  if (year.status === 'closed') {
    throw new ConflictException(
      'Нельзя зачислять учеников в закрытом учебном году',
    );
  }

  return validateAcademicYearDate(startDate, year.start_year).maxDate;
}
