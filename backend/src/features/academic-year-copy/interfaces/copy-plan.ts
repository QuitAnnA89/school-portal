import type { BellBlockDto } from '@/features/bell-times/dto/index.js';
import type {
  SchoolBreakType,
  Weekday,
} from '@/infrastructure/db/schema/index.js';

type Assignment = { lessonsPerWeek: number; teacherId: string | null };
type Dates = { startDate: string; endDate: string };
type Period = Dates & { name: string; type: SchoolBreakType };
type Schedule = { effectiveFrom: string; blocks: BellBlockDto[] };

export interface CopyPlan {
  classes: number[];
  subjects: {
    classNumber: number;
    subjectId: number;
    name: string;
    before: Assignment | null;
    after: Assignment | null;
  }[];
  terms: { number: number; before: Dates | null; after: Dates }[];
  schoolBreaks: {
    add: (Period & { sourceId: number })[];
    remove: (Period & { id: number })[];
  };
  bellTimes: {
    classNumber: number;
    weekday: Weekday;
    before: (Schedule & { id: number })[];
    after: Schedule | null;
  }[];
  warnings: string[];
  conflicts: string[];
}
