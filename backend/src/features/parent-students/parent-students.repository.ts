import { userNameFields, userNameOrder } from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  parent_students,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
} from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { FAMILY_EDITORS } from './family-editors.js';

type FamilyRole = 'parent' | 'student';

@Injectable()
export class ParentStudentsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findChildren(parentId: string) {
    const parent = this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, parentId), this.isEligibleMember('parent')))
      .as('parent');

    return this.db
      .select({ child: userNameFields })
      .from(parent)
      .leftJoin(parent_students, eq(parent_students.parent_id, parent.id))
      .leftJoin(
        users,
        and(
          eq(users.id, parent_students.student_id),
          this.isEligibleMember('student'),
        ),
      )
      .orderBy(...userNameOrder);
  }

  async findParents(studentId: string) {
    const student = this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, studentId), this.isEligibleMember('student')))
      .as('student');

    return this.db
      .select({ parent: { ...userNameFields, email: users.email } })
      .from(student)
      .leftJoin(parent_students, eq(parent_students.student_id, student.id))
      .leftJoin(
        users,
        and(
          eq(users.id, parent_students.parent_id),
          this.isEligibleMember('parent'),
        ),
      )
      .orderBy(...userNameOrder);
  }

  async createLink(parentId: string, studentId: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      const lockedIds = await this.lockEditor(tx, actorId, parentId, studentId);
      if (lockedIds === undefined) {
        return 'forbidden' as const;
      }

      const members = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(users.id, lockedIds),
            or(
              and(eq(users.id, parentId), this.isEligibleMember('parent')),
              and(eq(users.id, studentId), this.isEligibleMember('student')),
            ),
          ),
        );
      if (!members.some(({ id }) => id === parentId)) {
        return 'parent-not-found' as const;
      }
      if (!members.some(({ id }) => id === studentId)) {
        return 'student-not-found' as const;
      }

      const [link] = await tx
        .insert(parent_students)
        .values({ parent_id: parentId, student_id: studentId })
        .returning({
          parentId: parent_students.parent_id,
          studentId: parent_students.student_id,
        });
      return link;
    });
  }

  async deleteLink(parentId: string, studentId: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      const lockedIds = await this.lockEditor(tx, actorId);
      if (lockedIds === undefined) {
        return 'forbidden' as const;
      }

      const [link] = await tx
        .delete(parent_students)
        .where(
          and(
            eq(parent_students.parent_id, parentId),
            eq(parent_students.student_id, studentId),
          ),
        )
        .returning({ parentId: parent_students.parent_id });
      return link === undefined
        ? ('link-not-found' as const)
        : ('deleted' as const);
    });
  }

  private async lockEditor(
    tx: Transaction,
    actorId: string,
    ...memberIds: string[]
  ) {
    const accounts = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [actorId, ...memberIds]),
          isNull(users.deleted_at),
        ),
      )
      .orderBy(users.id)
      .for('update');
    const lockedIds = accounts.map(({ id }) => id);
    if (!lockedIds.includes(actorId)) {
      return undefined;
    }

    // FOR UPDATE на аккаунтах блокирует добавление ролей по FK,
    // а FOR SHARE на существующих ролях защищает от их снятия и изменения.
    const roles = await tx
      .select({ userId: users_roles.user_id, role: users_roles.role })
      .from(users_roles)
      .where(inArray(users_roles.user_id, lockedIds))
      .orderBy(users_roles.user_id, users_roles.role)
      .for('share');

    return roles.some(
      ({ userId, role }) =>
        userId === actorId &&
        FAMILY_EDITORS.some((allowed) => allowed === role),
    )
      ? lockedIds
      : undefined;
  }

  private isEligibleMember(role: FamilyRole) {
    const query = new QueryBuilder();
    const roleOwner = eq(users_roles.user_id, users.id);
    const conflictingRole =
      role === 'parent'
        ? eq(users_roles.role, 'student')
        : ne(users_roles.role, 'student');

    return and(
      isNull(users.deleted_at),
      isNotNull(role === 'parent' ? users.email : users.login),
      exists(
        query
          .select({ role: users_roles.role })
          .from(users_roles)
          .where(and(roleOwner, eq(users_roles.role, role))),
      ),
      notExists(
        query
          .select({ role: users_roles.role })
          .from(users_roles)
          .where(and(roleOwner, conflictingRole)),
      ),
    );
  }
}
