import type { UserNameResponse } from '@/features/users/interfaces/index.js';

export interface StudentArchiveStudentResponse extends UserNameResponse {
  login: string;
}
