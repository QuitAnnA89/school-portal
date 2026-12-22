import type { AcademicYearResponse } from './academic-year-response.dto.js';

export interface AcademicYearsResponse {
  current: AcademicYearResponse;
  draft: AcademicYearResponse;
}
