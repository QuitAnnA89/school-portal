import { isSessionActive } from '@/features/sessions/index.js';
import {
  lockUserSessions,
  revokeUserSessions,
  sessionLifetimeFields,
} from '@/features/sessions/utils/index.js';
import {
  activeCredentialsCondition,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  password_changes,
  sessions,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class PasswordsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findPasswordHash(userId: string) {
    const [user] = await this.db
      .select({ passwordHash: users.password_hash })
      .from(users)
      .where(eq(users.id, userId));

    return user?.passwordHash;
  }

  async changePassword(
    userId: string,
    sessionId: string,
    currentPasswordHash: string,
    newPasswordHash: string,
  ): Promise<boolean> {
    return this.db.transaction(
      async (tx) => {
        await tx.execute(userRowsForLock([userId], 'update'));
        await tx.execute(lockUserSessions(userId));

        const [session] = await tx
          .select(sessionLifetimeFields)
          .from(users)
          .innerJoin(users_roles, eq(users_roles.user_id, users.id))
          .innerJoin(sessions, eq(sessions.user_id, users.id))
          .where(
            and(
              activeCredentialsCondition(userId, currentPasswordHash),
              eq(sessions.id, sessionId),
            ),
          )
          .limit(1);
        if (session === undefined || !isSessionActive(session, new Date())) {
          return false;
        }

        await tx
          .update(users)
          .set({
            password_hash: newPasswordHash,
            password_is_temporary: false,
          })
          .where(eq(users.id, userId));
        await tx.insert(password_changes).values({
          user_id: userId,
          changed_by: userId,
        });
        await tx.execute(revokeUserSessions(userId));
        return true;
      },
      { isolationLevel: 'read committed' },
    );
  }
}
