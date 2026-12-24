import type { UserNameResponse } from '@/features/users/interfaces/index.js';
import type { StudentArchivePeriodResponse } from './student-archive-period-response.dto.js';
import type { StudentArchiveStatus } from './student-archive-status.js';
import type { StudentArchiveStudentResponse } from './student-archive-student-response.dto.js';

export interface StudentArchiveCardResponse {
  student: StudentArchiveStudentResponse;
  status: StudentArchiveStatus | null;
  parents: UserNameResponse[];
  periods: StudentArchivePeriodResponse[];
}
