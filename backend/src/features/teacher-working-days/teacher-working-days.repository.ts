import {
  getClassAssignmentError,
  schoolWriteRolesForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  teacher_working_days,
  users,
  users_roles,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, notInArray, sql } from 'drizzle-orm';

@Injectable()
export class TeacherWorkingDaysRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findTeachersWorkingDays() {
    return this.findWorkingDays();
  }

  async findTeacherWorkingDays(teacherId: string) {
    const rows = await this.findWorkingDays(teacherId);
    return rows.at(0);
  }

  async updateTeacherWorkingDays(
    teacherId: string,
    weekdays: Weekday[],
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await tx.execute(userRowsForLock([actorId, teacherId], 'update'));
      const roles = await tx.select().from(
        schoolWriteRolesForShare(actorId, {
          teacherIds: [teacherId],
          teacherCondition: isNull(users.deleted_at),
        }).as('working_days_roles'),
      );
      const accessError = getClassAssignmentError(roles, teacherId);
      if (accessError === 'forbidden') {
        return accessError;
      }
      if (accessError === 'teacher-not-found') {
        return undefined;
      }

      await tx
        .delete(teacher_working_days)
        .where(
          and(
            eq(teacher_working_days.teacher_id, teacherId),
            weekdays.length > 0
              ? notInArray(teacher_working_days.weekday, weekdays)
              : undefined,
          ),
        );
      if (weekdays.length > 0) {
        await tx
          .insert(teacher_working_days)
          .values(
            weekdays.map((weekday) => ({ teacher_id: teacherId, weekday })),
          )
          .onConflictDoNothing({
            target: [
              teacher_working_days.teacher_id,
              teacher_working_days.weekday,
            ],
          });
      }

      const rows = await this.findWorkingDays(teacherId, tx);
      return rows.at(0);
    });
  }

  async findTeacherWorkingDay(teacherId: string, weekday: Weekday) {
    const rows = await this.db
      .select({ weekday: teacher_working_days.weekday })
      .from(teacher_working_days)
      .innerJoin(users, eq(users.id, teacher_working_days.teacher_id))
      .innerJoin(
        users_roles,
        and(eq(users_roles.user_id, users.id), eq(users_roles.role, 'teacher')),
      )
      .where(
        and(
          eq(teacher_working_days.teacher_id, teacherId),
          eq(teacher_working_days.weekday, weekday),
          isNull(users.deleted_at),
        ),
      );
    return rows.at(0);
  }

  private async findWorkingDays(teacherId?: string, tx?: Transaction) {
    const db = tx ?? this.db;
    return db
      .select({
        id: users.id,
        last_name: users.last_name,
        name: users.name,
        middle_name: users.middle_name,
        weekdays: sql<Weekday[]>`COALESCE(
          array_agg(${teacher_working_days.weekday}::text
            ORDER BY ${teacher_working_days.weekday})
            FILTER (WHERE ${teacher_working_days.weekday} IS NOT NULL),
          ARRAY[]::text[]
        )`,
      })
      .from(users)
      .innerJoin(
        users_roles,
        and(eq(users_roles.user_id, users.id), eq(users_roles.role, 'teacher')),
      )
      .leftJoin(
        teacher_working_days,
        eq(teacher_working_days.teacher_id, users.id),
      )
      .where(
        and(
          isNull(users.deleted_at),
          teacherId === undefined ? undefined : eq(users.id, teacherId),
        ),
      )
      .groupBy(users.id)
      .orderBy(users.last_name, users.name, users.middle_name, users.id);
  }
}
