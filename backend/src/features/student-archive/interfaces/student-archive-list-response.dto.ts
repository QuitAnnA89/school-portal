import type { StudentArchiveEntryResponse } from './student-archive-entry-response.dto.js';

export interface StudentArchiveListResponse {
  items: StudentArchiveEntryResponse[];
  total: number;
  page: number;
  limit: number;
}
