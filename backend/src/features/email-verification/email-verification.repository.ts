import {
  emailLinkJobDateFields,
  emailLinkJobDates,
} from '@/features/email-jobs/utils/index.js';
import { revokePasswordResets } from '@/features/passwords/utils/index.js';
import { isSessionActive } from '@/features/sessions/index.js';
import { sessionLifetimeFields } from '@/features/sessions/utils/index.js';
import {
  accountRoleRowsForShare,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  email_jobs,
  email_verification_tokens as tokens,
  sessions,
  users,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  emailVerificationParticipantFields,
  emailVerificationParticipants,
  getEmailVerificationAccess,
  isEmailOccupiedCondition,
  revokeEmailVerifications,
} from './utils/index.js';

@Injectable()
export class EmailVerificationRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findEmail(userId: string) {
    return this.findAccess(userId, userId);
  }

  async createRequest(
    actorId: string,
    actorSessionId: string,
    userId: string,
    request: { id: string; email: string; tokenHash: string },
  ) {
    return this.db.transaction(
      async (tx) => {
        await this.lockParticipants(tx, actorId, userId);
        const [session] = await tx
          .select(sessionLifetimeFields)
          .from(sessions)
          .where(
            and(eq(sessions.id, actorSessionId), eq(sessions.user_id, actorId)),
          )
          .for('share');
        if (session === undefined || !isSessionActive(session, new Date())) {
          return 'unauthorized' as const;
        }

        const access = await this.findAccess(actorId, userId, tx);
        if (typeof access === 'string') {
          return access;
        }
        if (access.email === request.email && access.verified) {
          return 'already-verified' as const;
        }
        const [{ occupied }] = await tx
          .select({
            occupied: isEmailOccupiedCondition(request.email, userId),
          })
          .from(users)
          .where(eq(users.id, userId));
        if (occupied) {
          return 'occupied' as const;
        }

        await tx.execute(revokeEmailVerifications(userId));
        const [created] = await tx
          .insert(tokens)
          .values({
            id: request.id,
            user_id: userId,
            requested_by: actorId,
            previous_email: access.email,
            email: request.email,
            token_hash: request.tokenHash,
          })
          .returning(emailLinkJobDateFields(tokens));
        await tx.insert(email_jobs).values({
          kind: 'verify_email',
          user_id: userId,
          verification_id: request.id,
          ...emailLinkJobDates(created),
        });
        return 'created' as const;
      },
      { isolationLevel: 'read committed' },
    );
  }

  async confirmRequest(
    tokenHash: string,
    hasCurrentHash: (id: string) => boolean,
  ) {
    return this.db.transaction(
      async (tx) => {
        const [origin] = await tx
          .select({
            id: tokens.id,
            userId: tokens.user_id,
            actorId: tokens.requested_by,
          })
          .from(tokens)
          .where(
            and(
              eq(tokens.token_hash, tokenHash),
              this.openVerificationCondition(),
            ),
          );
        if (origin === undefined || !hasCurrentHash(origin.id)) {
          return 'invalid' as const;
        }

        const { id, userId, actorId } = origin;
        await this.lockParticipants(tx, actorId, userId);
        const [request] = await tx
          .select({
            email: tokens.email,
            previousEmail: tokens.previous_email,
          })
          .from(tokens)
          .where(
            and(
              eq(tokens.id, id),
              eq(tokens.user_id, userId),
              eq(tokens.requested_by, actorId),
              eq(tokens.token_hash, tokenHash),
              this.openVerificationCondition(),
            ),
          )
          .for('update');
        if (request === undefined) {
          return 'invalid' as const;
        }
        const access = await this.findAccess(actorId, userId, tx);
        if (
          typeof access === 'string' ||
          request.previousEmail !== access.email
        ) {
          return 'invalid' as const;
        }
        const [{ occupied }] = await tx
          .select({
            occupied: isEmailOccupiedCondition(request.email, userId),
          })
          .from(users)
          .where(eq(users.id, userId));
        if (occupied) {
          return 'occupied' as const;
        }

        const consumed = await tx
          .update(tokens)
          .set({ used_at: sql`statement_timestamp()` })
          .where(and(eq(tokens.id, id), this.openVerificationCondition()))
          .returning({ id: tokens.id });
        if (consumed.length === 0) {
          return 'invalid' as const;
        }

        await tx
          .update(users)
          .set({
            email: request.email,
            email_verified_at: sql`statement_timestamp()`,
            updated_at: sql`statement_timestamp()`,
          })
          .where(eq(users.id, userId));
        if (access.email !== request.email) {
          await tx.execute(revokePasswordResets(userId));
          if (access.verified) {
            await tx.insert(email_jobs).values({
              kind: 'email_changed',
              user_id: userId,
              verification_id: id,
              next_attempt_at: sql`statement_timestamp()`,
            });
          }
        }
        return 'confirmed' as const;
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async lockParticipants(
    tx: Transaction,
    actorId: string,
    userId: string,
  ) {
    const userIds = actorId === userId ? [userId] : [actorId, userId];
    await tx.execute(userRowsForLock(userIds, 'update'));
    await tx.execute(accountRoleRowsForShare(userIds));
  }

  private async findAccess(actorId: string, userId: string, tx?: Transaction) {
    const db = tx ?? this.db;
    const participants = emailVerificationParticipants(actorId, userId).as(
      'participants',
    );
    const rows = await db
      .select(emailVerificationParticipantFields(participants))
      .from(participants);
    return getEmailVerificationAccess(rows, actorId, userId);
  }

  private openVerificationCondition() {
    return and(
      isNull(tokens.used_at),
      isNull(tokens.revoked_at),
      gt(tokens.expires_at, sql`statement_timestamp()`),
    );
  }
}
