import type { HomeroomTeacherResponse } from './homeroom-teacher-response.dto.js';

export interface ClassResponse {
  id: string;
  classNumber: number;
  academicYearId: number;
  homeroomTeacher: HomeroomTeacherResponse | null;
}
