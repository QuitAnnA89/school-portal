import { hashToken } from '@/common/security/index.js';
import type {
  TransitionPlan,
  TransitionSnapshot,
} from '../interfaces/index.js';
import { getAcademicYearBounds } from './get-academic-year-bounds.js';

export function planYearTransition(
  snapshot: TransitionSnapshot,
): TransitionPlan {
  const { current, draft, periods } = snapshot;
  const { maxDate: currentEndDate } = getAcademicYearBounds(current.start_year);
  const { minDate: draftStartDate, maxDate: draftEndDate } =
    getAcademicYearBounds(draft.start_year);
  const draftClasses = snapshot.classes
    .filter((row) => row.yearId === draft.id)
    .map(({ id, classNumber }) => ({ id, classNumber, studentCount: 0 }));
  const nextClasses = new Map(
    draftClasses.map((row) => [row.classNumber, row]),
  );
  const currentStudents = groupRoster(periods, current.id, currentEndDate);
  const starters = groupRoster(periods, draft.id, draftStartDate);
  const draftStudents = new Set(
    periods
      .filter(
        (row) =>
          row.yearId === draft.id &&
          row.startDate <= draftEndDate &&
          (row.endDate === null || row.endDate >= draftStartDate),
      )
      .map((row) => row.student.id),
  );

  const plan: TransitionPlan = {
    preview: {
      currentYearId: current.id,
      draftYearId: draft.id,
      previewToken: hashToken(JSON.stringify(snapshot)),
      classes: draftClasses,
      transfers: [],
      graduates: [],
      unassigned: [],
    },
    currentEndDate,
    closePeriodIds: [],
    enrollments: [],
  };

  // Порядок снимка сохраняется, в том числе в общем списке конфликтов.
  for (const period of periods) {
    const { id, name, last_name, middle_name } = period.student;
    const previous = currentStudents.get(id);
    const starting = starters.get(id);
    const student = {
      studentId: id,
      name,
      lastName: last_name,
      middleName: middle_name,
      fromClassNumber: period.classNumber,
    };

    if (previous?.[0] === period) {
      const graduates = period.classNumber === draft.max_class_number;
      const target =
        period.classNumber < draft.max_class_number
          ? nextClasses.get(period.classNumber + 1)
          : undefined;
      if (
        previous.length > 1 ||
        !period.activeStudent ||
        draftStudents.has(id) ||
        (!graduates && target === undefined)
      ) {
        plan.preview.unassigned.push(student);
        continue;
      }

      if (target === undefined) {
        plan.preview.graduates.push(student);
      } else {
        target.studentCount++;
        plan.preview.transfers.push({
          ...student,
          toClassNumber: target.classNumber,
        });
        plan.enrollments.push({
          class_id: target.id,
          student_id: id,
          start_date: draftStartDate,
        });
      }
      if (period.endDate === null) {
        plan.closePeriodIds.push(period.id);
      }
    } else if (previous === undefined && starting?.[0] === period) {
      const target = nextClasses.get(period.classNumber);
      if (
        starting.length > 1 ||
        !period.activeStudent ||
        period.classNumber > draft.max_class_number ||
        target === undefined
      ) {
        plan.preview.unassigned.push(student);
      } else {
        target.studentCount++;
      }
    }
  }
  return plan;
}

function groupRoster(
  periods: TransitionSnapshot['periods'],
  yearId: number,
  date: string,
) {
  const roster = new Map<string, TransitionSnapshot['periods']>();
  for (const period of periods) {
    if (
      period.yearId !== yearId ||
      period.startDate > date ||
      (period.endDate !== null && period.endDate < date)
    ) {
      continue;
    }
    const group = roster.get(period.student.id);
    if (group === undefined) {
      roster.set(period.student.id, [period]);
    } else {
      group.push(period);
    }
  }
  return roster;
}
