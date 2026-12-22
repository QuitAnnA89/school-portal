import { getAcademicYearBounds } from '@/features/academic-years/utils/index.js';
import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
import { BadRequestException } from '@nestjs/common';
import type { PreviewAcademicYearCopyDto } from '../dto/index.js';
import type { CopyPlan, CopySnapshot } from '../interfaces/index.js';

type Dates = { startDate: string; endDate: string };

export function planCalendar(
  plan: CopyPlan,
  snapshot: CopySnapshot,
  dto: PreviewAcademicYearCopyDto,
  sourceYear: number,
  targetYear: number,
): void {
  const { minDate, maxDate } = getAcademicYearBounds(targetYear);

  function shift(date: string) {
    return (
      String(Number(date.slice(0, 4)) + targetYear - sourceYear) + date.slice(4)
    );
  }

  function project(row: Dates, edit: Dates | undefined, label: string) {
    const startDate = edit?.startDate ?? shift(row.startDate);
    const endDate = edit?.endDate ?? shift(row.endDate);
    if (
      !parseCalendarDate(startDate) ||
      !parseCalendarDate(endDate) ||
      startDate < minDate ||
      endDate > maxDate ||
      startDate > endDate
    ) {
      plan.conflicts.push(`${label}. Проверьте даты ${startDate} — ${endDate}`);
    }
    return { startDate, endDate };
  }

  if (dto.terms) {
    const source = snapshot.terms.filter(
      (row) => row.yearId === dto.sourceYearId,
    );
    const current = snapshot.terms.filter(
      (row) => row.yearId !== dto.sourceYearId,
    );
    const edits = new Map(dto.termDates?.map((item) => [item.number, item]));
    if (
      edits.size !== (dto.termDates?.length ?? 0) ||
      [...edits.keys()].some(
        (number) => !source.some((row) => row.number === number),
      )
    ) {
      throw new BadRequestException(
        'Укажите каждый исходный триместр не более одного раза',
      );
    }
    if (current.length && dto.mode !== 'replace') {
      plan.warnings.push(
        'В черновике уже настроены триместры. Их даты сохранены',
      );
    } else if (source.length !== 3) {
      plan.conflicts.push('Для копирования нужны три триместра исходного года');
    } else {
      let previousEnd: string | undefined;
      for (const row of source) {
        const { number } = row;
        const after = project(row, edits.get(number), `${number}-й триместр`);
        if (
          after.startDate === after.endDate ||
          (previousEnd && previousEnd >= after.startDate)
        ) {
          plan.conflicts.push(`Проверьте границы ${number}-го триместра`);
        }
        previousEnd = after.endDate;
        const old = current.find((term) => term.number === number);
        if (old?.startDate === after.startDate && old.endDate === after.endDate)
          continue;
        const before = old
          ? { startDate: old.startDate, endDate: old.endDate }
          : null;
        plan.terms.push({ number, before, after });
      }
    }
  }

  if (!dto.schoolBreaks) return;
  const source = snapshot.schoolBreaks.filter(
    (row) => row.yearId === dto.sourceYearId,
  );
  const current = snapshot.schoolBreaks.filter(
    (row) => row.yearId !== dto.sourceYearId,
  );
  const edits = new Map(dto.schoolBreakDates?.map((item) => [item.id, item]));
  if (
    edits.size !== (dto.schoolBreakDates?.length ?? 0) ||
    [...edits.keys()].some((id) => !source.some((row) => row.id === id))
  ) {
    throw new BadRequestException(
      'Укажите каждый период исходного года не более одного раза',
    );
  }
  const periods = source
    .map((row) => ({
      sourceId: row.id,
      name: row.name,
      type: row.type,
      ...project(row, edits.get(row.id), row.name),
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const kept = new Set<number>();
  for (const [index, period] of periods.entries()) {
    const previous = periods[index - 1];
    if (previous && previous.endDate >= period.startDate) {
      plan.conflicts.push(
        `Пересекаются периоды «${previous.name}» и «${period.name}»`,
      );
    }
    const match = current.find(
      (old) =>
        old.startDate <= period.endDate && old.endDate >= period.startDate,
    );
    if (
      match &&
      match.startDate === period.startDate &&
      match.endDate === period.endDate &&
      match.name === period.name &&
      match.type === period.type
    ) {
      kept.add(match.id);
      continue;
    }
    if (match && dto.mode !== 'replace') {
      plan.warnings.push(
        `«${period.name}» пропущен из-за пересечения с периодом «${match.name}» в черновике`,
      );
      continue;
    }
    plan.schoolBreaks.add.push(period);
  }
  if (dto.mode === 'replace') {
    for (const { id, name, type, startDate, endDate } of current) {
      if (!kept.has(id))
        plan.schoolBreaks.remove.push({ id, name, type, startDate, endDate });
    }
  }
}
