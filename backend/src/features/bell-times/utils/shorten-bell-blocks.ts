import type { BellBlockDto } from '../dto/index.js';

function toMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function toTime(minutes: number) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`;
}

export function shortenBellBlocks(
  blocks: BellBlockDto[],
  lessonMinutes: number,
  keepLunchTime: boolean,
): BellBlockDto[] {
  const result: BellBlockDto[] = [];
  let shift = 0;
  for (const { type, startTime, endTime } of blocks) {
    const start = toMinutes(startTime);
    const end = toMinutes(endTime);
    if (type === 'lunch' && keepLunchTime && shift > 0) {
      // Свободное время перед фиксированным обедом видно до сохранения.
      const previous = result.at(-1);
      if (previous?.type === 'break') {
        previous.endTime = startTime;
      } else {
        result.push({
          type: 'break',
          startTime: toTime(start - shift),
          endTime: startTime,
        });
      }
      shift = 0;
    }

    const newStart = start - shift;
    if (type === 'lesson') {
      shift += Math.max(0, end - start - lessonMinutes);
    }
    result.push({
      type,
      startTime: toTime(newStart),
      endTime: toTime(end - shift),
    });
  }
  return result;
}
