import type { Weekday } from '@/infrastructure/db/schema/index.js';
import type { BellBlockResponse } from './bell-block-response.dto.js';

export interface BellScheduleResponse {
  id: number;
  classId: string;
  weekday: Weekday;
  effectiveFrom: string;
  oneOff: boolean;
  blocks: BellBlockResponse[];
}
