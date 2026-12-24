import type { StudentArchivePeriodResponse } from './student-archive-period-response.dto.js';
import type { StudentArchiveStatus } from './student-archive-status.js';
import type { StudentArchiveStudentResponse } from './student-archive-student-response.dto.js';

export interface StudentArchiveEntryResponse {
  student: StudentArchiveStudentResponse;
  status: StudentArchiveStatus;
  lastPeriod: StudentArchivePeriodResponse;
}
