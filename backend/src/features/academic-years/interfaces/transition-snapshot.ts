import type { AcademicYear, User } from '@/infrastructure/db/schema/index.js';

type TransitionYear = Pick<
  AcademicYear,
  'id' | 'start_year' | 'status' | 'max_class_number'
>;

export type TransitionYearError =
  'not-current' | 'invalid-draft' | 'year-limit-reached';

export interface TransitionSnapshot {
  current: TransitionYear;
  draft: TransitionYear;
  classes: { id: string; yearId: number; classNumber: number }[];
  periods: {
    id: string;
    yearId: number;
    classId: string;
    classNumber: number;
    startDate: string;
    endDate: string | null;
    student: Pick<User, 'id' | 'name' | 'last_name' | 'middle_name'>;
    activeStudent: boolean;
  }[];
}
