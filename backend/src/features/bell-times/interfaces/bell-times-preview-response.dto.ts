import type { BellDayDto } from '../dto/index.js';

export interface BellTimesPreviewResponse {
  academicYearId: number;
  days: BellDayDto[];
}
