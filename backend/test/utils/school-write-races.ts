import type { Database, Transaction } from '@/infrastructure/db/index.js';
import { account_blocks, classes } from '@/infrastructure/db/schema/index.js';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request, { type Test } from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import { lockUsers, runInLockQueue } from './run-with-lock.js';
import type { TestUsers } from './test-users.js';

export async function runAfterLoginBlock(
  db: Database,
  lockTarget: (tx: Transaction) => PromiseLike<unknown>,
  actorId: string,
  blockedBy: string,
  write: Test,
) {
  const [response] = await runInLockQueue(
    db,
    async (tx) => {
      // Запрос проходит guard, пока блокировка входа ещё не зафиксирована.
      await lockUsers(actorId)(tx);
      await lockTarget(tx);
      const [block] = await tx
        .insert(account_blocks)
        .values({ user_id: actorId, blocked_by: blockedBy })
        .returning({ id: account_blocks.id });
      onTestFinished(async () => {
        await db.delete(account_blocks).where(eq(account_blocks.id, block.id));
      });
    },
    [write.expect('Content-Type', /json/)],
  );
  return response;
}

export async function enrollAlongsideHomeroomAssignment(
  app: INestApplication<App>,
  db: Database,
  actors: TestUsers,
  schoolClass: { id: string; academicYearId: number; classNumber: number },
  enrollment: Test,
) {
  const teacherId = actors.teacher.id;
  onTestFinished(async () => {
    await db
      .update(classes)
      .set({ homeroom_teacher_id: null })
      .where(eq(classes.id, schoolClass.id));
  });
  const [assigned, enrolled] = await runInLockQueue(
    db,
    lockUsers(actors.deputy.id),
    [
      request(app.getHttpServer())
        .patch(`/classes/${schoolClass.id}/homeroom-teacher`)
        .auth(actors.deputy.accessToken, { type: 'bearer' })
        .send({ homeroomTeacherId: teacherId })
        .expect('Content-Type', /json/)
        .expect(200, {
          ...schoolClass,
          homeroomTeacher: {
            id: teacherId,
            name: 'Анна',
            lastName: 'Иванова',
            middleName: 'Сергеевна',
          },
        }),
      enrollment.expect('Content-Type', /json/).expect(201),
    ],
  );
  expect(assigned.get('Set-Cookie')).toBeUndefined();
  expect(enrolled.get('Set-Cookie')).toBeUndefined();
  expect(
    await db
      .select({ homeroomTeacherId: classes.homeroom_teacher_id })
      .from(classes)
      .where(eq(classes.id, schoolClass.id)),
  ).toEqual([{ homeroomTeacherId: teacherId }]);
  return enrolled;
}
