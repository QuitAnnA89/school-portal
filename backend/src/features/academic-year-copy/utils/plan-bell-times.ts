import { getAcademicYearBounds } from '@/features/academic-years/utils/index.js';
import { validateBellBlocks } from '@/features/bell-times/utils/index.js';
import type { PreviewAcademicYearCopyDto } from '../dto/index.js';
import type { CopyPlan, CopySnapshot } from '../interfaces/index.js';

export function planBellTimes(
  plan: CopyPlan,
  snapshot: CopySnapshot,
  dto: PreviewAcademicYearCopyDto,
  targetYear: number,
): void {
  const { minDate: targetStartDate } = getAcademicYearBounds(targetYear);

  // В источнике по одной недельной версии на будний день, в черновике может быть несколько.
  const days = new Map<string, CopyPlan['bellTimes'][number]>();
  for (const {
    yearId,
    id,
    classNumber,
    weekday,
    effectiveFrom,
    blocks,
  } of snapshot.bellTimes) {
    const key = `${classNumber}:${weekday}`;
    let day = days.get(key);
    if (!day) {
      day = { classNumber, weekday, before: [], after: null };
      days.set(key, day);
    }
    if (yearId === dto.sourceYearId) {
      if (!blocks.length) {
        plan.conflicts.push(`В исходной сетке звонков № ${id} нет блоков`);
        continue;
      }
      validateBellBlocks(blocks);
      day.after = { effectiveFrom: targetStartDate, blocks };
    } else {
      day.before.push({ id, effectiveFrom, blocks });
    }
  }
  for (const day of days.values()) {
    const { before, after } = day;
    if (dto.mode !== 'replace' && before.length) continue;
    if (!before.length && !after) continue;
    const [existing] = before;
    if (
      before.length === 1 &&
      after &&
      existing.effectiveFrom === after.effectiveFrom &&
      existing.blocks.length === after.blocks.length &&
      existing.blocks.every(
        (block, i) =>
          block.type === after.blocks[i].type &&
          block.startTime === after.blocks[i].startTime &&
          block.endTime === after.blocks[i].endTime,
      )
    )
      continue;
    plan.bellTimes.push(day);
  }
}
