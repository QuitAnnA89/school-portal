import type {
  AcademicYearStatus,
  SchoolBreakType,
  Weekday,
} from '@/infrastructure/db/schema/index.js';
import type { BellBlockDto } from '@/features/bell-times/dto/index.js';

export interface CopySnapshot {
  years: {
    id: number;
    startYear: number;
    status: AcademicYearStatus;
    maxClassNumber: number;
  }[];
  classes: { id: string; yearId: number; classNumber: number }[];
  subjects: {
    yearId: number;
    classNumber: number;
    subjectId: number;
    name: string;
    lessonsPerWeek: number;
    teacherId: string | null;
    teacherActive: boolean;
    deleted: boolean;
  }[];
  terms: {
    yearId: number;
    number: number;
    startDate: string;
    endDate: string;
  }[];
  schoolBreaks: {
    yearId: number;
    id: number;
    name: string;
    type: SchoolBreakType;
    startDate: string;
    endDate: string;
  }[];
  bellTimes: {
    yearId: number;
    id: number;
    classNumber: number;
    weekday: Weekday;
    effectiveFrom: string;
    blocks: BellBlockDto[];
  }[];
}
