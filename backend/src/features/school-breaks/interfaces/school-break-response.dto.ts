import type { SchoolBreakType } from '@/infrastructure/db/schema/index.js';

export class SchoolBreakResponse {
  id: number;
  academicYearId: number;
  type: SchoolBreakType;
  name: string;
  startDate: string;
  endDate: string;
}
