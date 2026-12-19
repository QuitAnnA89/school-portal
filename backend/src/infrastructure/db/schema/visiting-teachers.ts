import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const visiting_teachers = pgTable('visiting_teachers', {
  teacher_id: uuid()
    .primaryKey()
    .references(() => users.id),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
export type VisitingTeacher = typeof visiting_teachers.$inferSelect;
export type NewVisitingTeacher = typeof visiting_teachers.$inferInsert;
