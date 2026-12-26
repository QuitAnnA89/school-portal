import {
  emailVerificationParticipantFields,
  emailVerificationParticipants,
  getEmailVerificationAccess,
  isEmailOccupiedCondition,
} from '@/features/email-verification/utils/index.js';
import {
  openPasswordResetCondition,
  passwordResetAccountCondition,
} from '@/features/passwords/utils/index.js';
import {
  accountRoleRowsForShare,
  activeRoleCondition,
  loginAllowedCondition,
  userRowsForLock,
} from '@/features/users/utils/index.js';
import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  email_jobs,
  email_verification_tokens as verifications,
  MAX_EMAIL_JOB_ATTEMPTS,
  password_reset_tokens as resets,
  users,
  users_roles,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  isNotNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import type { GetEmailJobsQueryDto } from './dto/index.js';
import type {
  EmailDelivery,
  EmailJobCompletion,
  EmailJobLease,
} from './interfaces/index.js';

type DeliveryJob = EmailJobLease | Pick<EmailJobLease, 'id' | 'kind'>;
type DeliveryResult = EmailDelivery | 'expired' | 'unavailable' | undefined;

@Injectable()
export class EmailJobsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async createTest(userId: string) {
    return this.db.transaction(
      async (tx) => {
        await this.lockAccounts(tx, [userId]);

        const [recipient] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, userId),
              this.activeAdminCondition(),
              isNotNull(users.email),
            ),
          );
        if (recipient === undefined) {
          return undefined;
        }

        const [job] = await tx
          .insert(email_jobs)
          .values({
            kind: 'test',
            user_id: recipient.id,
            next_attempt_at: sql`statement_timestamp()`,
          })
          .returning({ id: email_jobs.id });
        return job;
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findJobs({ status, page, limit }: GetEmailJobsQueryDto) {
    const filter =
      status === undefined ? undefined : eq(email_jobs.status, status);
    const offset = (page - 1) * limit;
    return this.db.transaction(
      async (tx) => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(email_jobs)
          .where(filter);
        if (offset >= total) {
          return { rows: [], total };
        }

        const rows = await tx
          .select({
            id: email_jobs.id,
            kind: email_jobs.kind,
            status: email_jobs.status,
            attempts: email_jobs.attempts,
            createdAt: email_jobs.created_at,
            nextAttemptAt: email_jobs.next_attempt_at,
            expiresAt: email_jobs.expires_at,
            sentAt: email_jobs.sent_at,
            errorCode: email_jobs.error_code,
          })
          .from(email_jobs)
          .where(filter)
          .orderBy(desc(email_jobs.created_at), desc(email_jobs.id))
          .limit(limit)
          .offset(offset);
        return { rows, total };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async retryJob(
    id: string,
    actorId: string,
    canDeliver: (delivery: EmailDelivery) => boolean,
  ) {
    return this.db.transaction(
      async (tx) => {
        const [job] = await tx
          .select({
            userId: email_jobs.user_id,
            requestedBy: verifications.requested_by,
          })
          .from(email_jobs)
          .leftJoin(
            verifications,
            eq(verifications.id, email_jobs.verification_id),
          )
          .where(eq(email_jobs.id, id));
        if (job === undefined) {
          return 'not-found' as const;
        }

        const accountIds = [actorId, job.userId];
        if (job.requestedBy !== null) {
          accountIds.push(job.requestedBy);
        }
        await this.lockAccounts(tx, accountIds);
        const [actor] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, actorId), this.activeAdminCondition()));
        if (actor === undefined) {
          return 'forbidden' as const;
        }

        const [current] = await tx
          .select({
            id: email_jobs.id,
            kind: email_jobs.kind,
            status: email_jobs.status,
          })
          .from(email_jobs)
          .where(eq(email_jobs.id, id))
          .for('update');
        if (current === undefined) {
          return 'not-found' as const;
        }
        if (current.status !== 'failed') {
          return 'retry-unavailable' as const;
        }
        const recipient = await this.findRecipient(current, tx);
        if (
          !recipient ||
          typeof recipient === 'string' ||
          !canDeliver(recipient)
        ) {
          return 'retry-unavailable' as const;
        }

        const queued = await tx
          .update(email_jobs)
          .set({
            status: 'pending',
            attempts: 0,
            error_code: null,
            next_attempt_at: sql`statement_timestamp()`,
          })
          .where(
            and(
              eq(email_jobs.id, id),
              eq(email_jobs.user_id, job.userId),
              eq(email_jobs.status, 'failed'),
              gt(email_jobs.expires_at, sql`statement_timestamp()`),
            ),
          )
          .returning({ id: email_jobs.id });
        return queued.at(0) ?? ('retry-unavailable' as const);
      },
      { isolationLevel: 'read committed' },
    );
  }

  async cancelExpiredJobs(limit: number): Promise<void> {
    const expiredJobs = this.db.$with('expired_jobs').as(
      this.db
        .select({ id: email_jobs.id })
        .from(email_jobs)
        .where(
          and(
            lte(email_jobs.expires_at, sql`statement_timestamp()`),
            or(
              sql`${email_jobs.status} = 'pending'`,
              this.processingWithExpiredLeaseCondition(),
            ),
          ),
        )
        .orderBy(email_jobs.created_at, email_jobs.id)
        .limit(limit)
        .for('update', { skipLocked: true }),
    );

    await this.db
      .with(expiredJobs)
      .update(email_jobs)
      .set(
        this.getCompletionFields({ status: 'cancelled', errorCode: 'expired' }),
      )
      .from(expiredJobs)
      .where(eq(email_jobs.id, expiredJobs.id));
  }

  async claimNextJob() {
    return this.db.transaction(
      async (tx) => {
        const now = sql`statement_timestamp()`;
        const [job] = await tx
          .select({
            id: email_jobs.id,
            kind: email_jobs.kind,
            attempts: email_jobs.attempts,
          })
          .from(email_jobs)
          .where(
            and(
              gt(email_jobs.expires_at, now),
              or(
                and(
                  sql`${email_jobs.status} = 'pending'`,
                  lte(email_jobs.next_attempt_at, now),
                ),
                this.processingWithExpiredLeaseCondition(),
              ),
            ),
          )
          .orderBy(email_jobs.created_at, email_jobs.id)
          .limit(1)
          .for('update', { skipLocked: true });

        if (job === undefined) {
          return undefined;
        }
        if (job.attempts >= MAX_EMAIL_JOB_ATTEMPTS) {
          await tx
            .update(email_jobs)
            .set(
              this.getCompletionFields({
                status: 'failed',
                errorCode: 'interrupted',
              }),
            )
            .where(eq(email_jobs.id, job.id));
          return 'settled' as const;
        }

        const leaseId = randomUUID();
        const attempts = job.attempts + 1;
        await tx
          .update(email_jobs)
          .set({
            status: 'processing',
            attempts,
            error_code: null,
            next_attempt_at: null,
            lease_id: leaseId,
            lease_until: sql`${now} + interval '2 minutes'`,
          })
          .where(eq(email_jobs.id, job.id));
        return { id: job.id, kind: job.kind, leaseId, attempts };
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findDeliveryRecipient(job: EmailJobLease) {
    return this.findRecipient(job);
  }

  private deliveryCondition(job: DeliveryJob) {
    return and(
      eq(email_jobs.kind, job.kind),
      'leaseId' in job
        ? and(this.leaseCondition(job), this.leaseIsCurrentCondition())
        : eq(email_jobs.id, job.id),
    );
  }

  private async findRecipient(
    job: DeliveryJob,
    tx?: Transaction,
  ): Promise<DeliveryResult> {
    if (job.kind === 'reset_password') {
      return this.findResetRecipient(job, tx);
    }

    const db = tx ?? this.db;
    // У заявки, адреса и полномочий должен быть один снимок перед отправкой.
    const participants = emailVerificationParticipants(
      verifications.requested_by,
      verifications.user_id,
    ).as('participants');
    const rows = await db
      .select({
        email: users.email,
        participant: emailVerificationParticipantFields(participants),
        expired: sql<boolean>`${email_jobs.expires_at} <= statement_timestamp()`,
        verification: {
          id: verifications.id,
          userId: verifications.user_id,
          actorId: verifications.requested_by,
          email: verifications.email,
          previousEmail: verifications.previous_email,
          tokenHash: verifications.token_hash,
          usedAt: verifications.used_at,
          revokedAt: verifications.revoked_at,
        },
        verificationExpired: sql<boolean>`${verifications.expires_at} <= statement_timestamp()`,
        occupied: sql<boolean>`${isEmailOccupiedCondition(verifications.email, verifications.user_id)}`,
      })
      .from(email_jobs)
      .leftJoin(users, this.currentTestRecipientCondition())
      .leftJoin(verifications, eq(verifications.id, email_jobs.verification_id))
      .leftJoinLateral(participants, eq(email_jobs.kind, 'verify_email'))
      .where(this.deliveryCondition(job));

    const [recipient] = rows;
    if (recipient === undefined) {
      return undefined;
    }
    if (recipient.expired) {
      return 'expired';
    }
    const { kind } = job;
    const { verification } = recipient;
    if (kind === 'test') {
      return recipient.email === null
        ? 'unavailable'
        : { kind, email: recipient.email };
    }
    if (!verification || verification.revokedAt !== null) {
      return 'unavailable';
    }
    // Уведомление о состоявшейся замене имеет собственный срок и не содержит ссылки.
    if (kind === 'email_changed') {
      return verification.usedAt &&
        verification.previousEmail !== verification.email
        ? { kind, email: verification.previousEmail }
        : 'unavailable';
    }
    if (recipient.verificationExpired) {
      return 'expired';
    }
    if (verification.usedAt !== null || recipient.occupied) {
      return 'unavailable';
    }

    const { actorId, userId } = verification;
    const access = getEmailVerificationAccess(
      rows.flatMap(({ participant }) => (participant ? [participant] : [])),
      actorId,
      userId,
    );
    if (
      typeof access === 'string' ||
      access.email !== verification.previousEmail
    ) {
      return 'unavailable';
    }
    return {
      kind,
      email: verification.email,
      requestId: verification.id,
      tokenHash: verification.tokenHash,
    };
  }

  private async findResetRecipient(
    job: DeliveryJob,
    tx?: Transaction,
  ): Promise<DeliveryResult> {
    const db = tx ?? this.db;
    const [recipient] = await db
      .select({
        requestId: resets.id,
        tokenHash: resets.token_hash,
        email: users.email,
        expired: sql<boolean>`least(${email_jobs.expires_at}, ${resets.expires_at}) <= statement_timestamp()`,
      })
      .from(email_jobs)
      .innerJoin(resets, eq(resets.id, email_jobs.reset_id))
      .leftJoin(
        users,
        and(
          eq(users.id, resets.user_id),
          eq(users.email, resets.email),
          openPasswordResetCondition(),
          passwordResetAccountCondition(),
        ),
      )
      .where(this.deliveryCondition(job));
    if (recipient === undefined) {
      return undefined;
    }
    if (recipient.expired) {
      return 'expired';
    }
    if (recipient.email === null) {
      return 'unavailable';
    }
    return {
      kind: 'reset_password',
      email: recipient.email,
      requestId: recipient.requestId,
      tokenHash: recipient.tokenHash,
    };
  }

  async completeJob(
    job: EmailJobLease,
    completion: EmailJobCompletion,
  ): Promise<void> {
    return this.db.transaction(
      async (tx) => {
        const [current] = await tx
          .select({ id: email_jobs.id })
          .from(email_jobs)
          .where(this.leaseCondition(job))
          .for('update');
        if (current === undefined) {
          return;
        }

        const activeLease = and(
          eq(email_jobs.id, current.id),
          this.leaseIsCurrentCondition(),
        );
        let result = completion;
        if (completion.status !== 'sent') {
          const [state] = await tx
            .select({
              expired: sql<boolean>`${email_jobs.expires_at} <= statement_timestamp()`,
            })
            .from(email_jobs)
            .where(activeLease);
          if (state === undefined) {
            return;
          }
          if (state.expired) {
            result = { status: 'cancelled', errorCode: 'expired' };
          }
        }

        await tx
          .update(email_jobs)
          .set(this.getCompletionFields(result))
          .where(activeLease);
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async lockAccounts(tx: Transaction, userIds: string[]) {
    await tx.execute(userRowsForLock(userIds));
    await tx.execute(accountRoleRowsForShare(userIds));
  }

  private activeAdminCondition() {
    return and(
      loginAllowedCondition(),
      exists(
        new QueryBuilder()
          .select({ id: users_roles.user_id })
          .from(users_roles)
          .where(
            and(
              eq(users_roles.user_id, users.id),
              eq(users_roles.role, 'admin'),
              activeRoleCondition(),
            ),
          ),
      ),
    );
  }

  private currentTestRecipientCondition() {
    return and(
      eq(email_jobs.kind, 'test'),
      eq(users.id, email_jobs.user_id),
      lte(users.updated_at, email_jobs.created_at),
      isNotNull(users.email),
      this.activeAdminCondition(),
    );
  }

  private leaseCondition(job: EmailJobLease) {
    return and(
      eq(email_jobs.id, job.id),
      eq(email_jobs.lease_id, job.leaseId),
      eq(email_jobs.status, 'processing'),
    );
  }

  private leaseIsCurrentCondition() {
    return gt(email_jobs.lease_until, sql`statement_timestamp()`);
  }

  private processingWithExpiredLeaseCondition() {
    return and(
      sql`${email_jobs.status} = 'processing'`,
      lte(email_jobs.lease_until, sql`statement_timestamp()`),
    );
  }

  private getCompletionFields(completion: EmailJobCompletion) {
    return {
      status: completion.status,
      error_code: completion.status === 'sent' ? null : completion.errorCode,
      sent_at: completion.status === 'sent' ? sql`statement_timestamp()` : null,
      next_attempt_at:
        completion.status === 'pending'
          ? sql`statement_timestamp() + ${completion.delaySeconds} * interval '1 second'`
          : null,
      lease_id: null,
      lease_until: null,
    };
  }
}
