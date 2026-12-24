import { SCHOOL_WEEKDAYS } from '@/infrastructure/db/schema/index.js';

export function defaultTeacherWorkingDayRows(teacherId: string) {
  return SCHOOL_WEEKDAYS.map((weekday) => ({ teacher_id: teacherId, weekday }));
}
