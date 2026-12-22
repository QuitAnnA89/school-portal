import type { Weekday } from '@/infrastructure/db/schema/index.js';

export interface TeacherWorkingDaysResponse {
  teacherId: string;
  lastName: string;
  name: string;
  middleName: string | null;
  weekdays: Weekday[];
}
