import type { TermItemDto } from '../dto/index.js';

export function toTermRow({ number, startDate, endDate }: TermItemDto) {
  return { number, start_date: startDate, end_date: endDate };
}
