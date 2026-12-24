import {
  account_blocks,
  class_students,
  student_withdrawals,
  users,
} from '@/infrastructure/db/schema/index.js';
import {
  and,
  eq,
  exists,
  isNull,
  not,
  notExists,
  type SQLWrapper,
} from 'drizzle-orm';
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

// Ограничение входа не меняет состав класса, должности и семейные связи.
export function noLoginBlockCondition(userId: string | SQLWrapper) {
  return notExists(
    new QueryBuilder()
      .select({ id: account_blocks.id })
      .from(account_blocks)
      .where(
        and(
          eq(account_blocks.user_id, userId),
          isNull(account_blocks.unblocked_at),
        ),
      ),
  );
}

export function loginAllowedCondition() {
  return and(activeUserCondition(), noLoginBlockCondition(users.id));
}
