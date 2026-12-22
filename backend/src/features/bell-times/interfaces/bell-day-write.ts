import type {
  BellBlockType,
  Weekday,
} from '@/infrastructure/db/schema/index.js';

export interface BellDayWrite {
  class_id: string;
  weekday: Weekday;
  effective_from: string;
  one_off: boolean;
  blocks: { type: BellBlockType; start_time: string; end_time: string }[];
}
