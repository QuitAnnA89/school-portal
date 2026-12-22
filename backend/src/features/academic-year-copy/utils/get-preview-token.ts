import { hashToken } from '@/common/security/index.js';
import type { PreviewAcademicYearCopyDto } from '../dto/index.js';
import type { CopySnapshot } from '../interfaces/index.js';

// Версия включает выбор пользователя и обе стороны копирования. Изменения
// предметов, периодов и звонков не обновляют updated_at самого года.
export function getPreviewToken(
  targetId: number,
  dto: PreviewAcademicYearCopyDto,
  snapshot: CopySnapshot,
): string {
  return hashToken(
    JSON.stringify({
      targetId,
      sourceYearId: dto.sourceYearId,
      mode: dto.mode ?? 'merge',
      classNumbers: dto.classNumbers?.toSorted((a, b) => a - b),
      classes: dto.classes ?? false,
      subjects: dto.subjects ?? false,
      teachers: dto.teachers ?? false,
      bellTimes: dto.bellTimes ?? false,
      bellTimesDate: dto.bellTimesDate,
      terms: dto.terms ?? false,
      termDates: dto.termDates
        ?.toSorted((a, b) => a.number - b.number)
        .map(({ number, startDate, endDate }) => [number, startDate, endDate]),
      schoolBreaks: dto.schoolBreaks ?? false,
      schoolBreakDates: dto.schoolBreakDates
        ?.toSorted((a, b) => a.id - b.id)
        .map(({ id, startDate, endDate }) => [id, startDate, endDate]),
      snapshot,
    }),
  );
}
