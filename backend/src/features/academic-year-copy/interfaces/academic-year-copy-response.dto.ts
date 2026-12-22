import type { CopyPlan } from './copy-plan.js';

export interface AcademicYearCopyResponse {
  sourceYearId: number;
  targetYearId: number;
  mode: 'merge' | 'replace';
  previewToken: string;
  changes: CopyPlan;
}
