import type { BellBlockType } from '@/infrastructure/db/schema/index.js';

export interface BellBlockResponse {
  type: BellBlockType;
  startTime: string;
  endTime: string;
  lessonNumber: number | null;
}
