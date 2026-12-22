import type { BellDayWrite } from '../interfaces/index.js';

export function bellScheduleKey(day: Omit<BellDayWrite, 'blocks'>) {
  return `${day.class_id}:${day.weekday}:${day.effective_from}:${day.one_off}`;
}
