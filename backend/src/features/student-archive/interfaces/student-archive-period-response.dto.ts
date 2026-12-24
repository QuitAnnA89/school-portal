import type { AcademicYearStatus } from '@/infrastructure/db/schema/index.js';

export interface StudentArchivePeriodResponse {
  id: string;
  academicYearId: number;
  startYear: number;
  yearStatus: AcademicYearStatus;
  classId: string;
  classNumber: number;
  startDate: string;
  endDate: string | null;
  withdrawalId: string | null;
  withdrawalDate: string | null;
  newEnrollmentId: string | null;
}
