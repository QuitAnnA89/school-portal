import { bell_schedules } from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

export const bellScheduleFields = {
  id: bell_schedules.id,
  class_id: bell_schedules.class_id,
  weekday: bell_schedules.weekday,
  effective_from: bell_schedules.effective_from,
  one_off: bell_schedules.one_off,
};

export const bellScheduleUpdate = {
  target: [
    bell_schedules.class_id,
    bell_schedules.weekday,
    bell_schedules.effective_from,
    bell_schedules.one_off,
  ],
  set: { updated_at: sql`statement_timestamp()` },
};
