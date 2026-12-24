import type { AdultUserResponse } from '@/features/users/interfaces/index.js';
import type { Role } from '@/infrastructure/db/schema/index.js';

export class StaffDismissalPreviewResponse {
  user: AdultUserResponse;
  removedRoles: Role[];
  remainingRoles: Role[];
  deputyTerm: { startDate: string; endDate: string } | null;
  homerooms: {
    classId: string;
    academicYearId: number;
    startYear: number;
    classNumber: number;
  }[];
  classSubjects: (StaffDismissalPreviewResponse['homerooms'][number] & {
    id: number;
    subjectId: number;
    subjectName: string;
    lessonsPerWeek: number;
  })[];
  previewToken: string;
}
