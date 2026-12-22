import type { Weekday } from '@/infrastructure/db/schema/index.js';
import type { BellBlockDto } from '../dto/index.js';

export interface BellDayWrite {
  class_id: string;
  weekday: Weekday;
  effective_from: string;
  one_off: boolean;
  blocks: BellBlockDto[];
}
