import type { NewBellBlock } from '@/infrastructure/db/schema/index.js';
import type { BellDayWrite } from '../interfaces/index.js';
import { bellScheduleKey } from './bell-schedule-key.js';

export function toBellScheduleRow(day: BellDayWrite) {
  return {
    class_id: day.class_id,
    weekday: day.weekday,
    effective_from: day.effective_from,
    one_off: day.one_off,
  };
}

export function assignScheduleIds(
  days: BellDayWrite[],
  schedules: (Omit<BellDayWrite, 'blocks'> & { id: number })[],
): NewBellBlock[] {
  const idsByKey = new Map(
    schedules.map((schedule) => [bellScheduleKey(schedule), schedule.id]),
  );
  return days.flatMap((day) => {
    const scheduleId = idsByKey.get(bellScheduleKey(day));
    if (scheduleId === undefined) {
      throw new Error(
        'Не удалось сопоставить сохранённое расписание звонков с запросом',
      );
    }

    return day.blocks.map(({ type, startTime, endTime }, index) => ({
      schedule_id: scheduleId,
      position: index + 1,
      type,
      start_time: startTime,
      end_time: endTime,
    }));
  });
}
