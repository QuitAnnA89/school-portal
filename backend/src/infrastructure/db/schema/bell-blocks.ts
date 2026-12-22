import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, time } from 'drizzle-orm/pg-core';
import { bell_schedules } from './bell-schedules.js';
import { bellBlockTypeEnum } from './enums/index.js';

export const bell_blocks = pgTable(
  'bell_blocks',
  {
    schedule_id: integer()
      .references(() => bell_schedules.id, { onDelete: 'cascade' })
      .notNull(),
    position: integer().notNull(),
    type: bellBlockTypeEnum().notNull(),
    start_time: time().notNull(),
    end_time: time().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schedule_id, t.position] }),
    check('bell_blocks_position_range', sql`${t.position} BETWEEN 1 AND 100`),
    check(
      'bell_blocks_start_time_less_than_end_time',
      sql`${t.start_time} < ${t.end_time}`,
    ),
    check(
      'bell_blocks_time_minute_precision',
      sql`EXTRACT(SECOND FROM ${t.start_time}) = 0 AND
        EXTRACT(SECOND FROM ${t.end_time}) = 0`,
    ),
    check(
      'bell_blocks_end_time_before_midnight',
      sql`${t.end_time} < TIME '24:00'`,
    ),
  ],
);

export type BellBlock = typeof bell_blocks.$inferSelect;
export type NewBellBlock = typeof bell_blocks.$inferInsert;
