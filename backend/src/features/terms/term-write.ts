import { terms } from '@/infrastructure/db/schema/index.js';
import { sql } from 'drizzle-orm';

export const termDateUpdate = {
  target: [terms.academic_year_id, terms.number],
  set: {
    start_date: sql`excluded.start_date`,
    end_date: sql`excluded.end_date`,
  },
};
