import {
  class_students,
  student_withdrawals,
  users,
} from '@/infrastructure/db/schema/index.js';
import { and, eq, exists, isNull, not } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

export function unresolvedWithdrawalCondition() {
  return exists(
    new QueryBuilder()
      .select({ id: student_withdrawals.id })
      .from(class_students)
      .innerJoin(
        student_withdrawals,
        eq(student_withdrawals.class_student_id, class_students.id),
      )
      .where(
        and(
          eq(class_students.student_id, users.id),
          isNull(student_withdrawals.resolved_at),
        ),
      ),
  );
}

export function activeUserCondition() {
  return and(isNull(users.deleted_at), not(unresolvedWithdrawalCondition()));
}
