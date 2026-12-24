import type { NewClassStudent } from '@/infrastructure/db/schema/index.js';
import type { NextYearPreviewResponse } from './next-year-preview-response.dto.js';

export interface TransitionPlan {
  preview: NextYearPreviewResponse;
  currentEndDate: string;
  closePeriodIds: string[];
  enrollments: Pick<
    NewClassStudent,
    'class_id' | 'student_id' | 'start_date'
  >[];
}
