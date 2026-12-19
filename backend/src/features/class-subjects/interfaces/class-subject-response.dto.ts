import type { SubjectResponse } from '@/features/subjects/interfaces/subject-response.dto.js';
import type { ClassSubjectTeacherResponse } from './class-subject-teacher-response.dto.js';

export interface ClassSubjectResponse {
  id: number;
  classId: string;
  subject: SubjectResponse;
  lessonsPerWeek: number;
  teacher: ClassSubjectTeacherResponse | null;
}
