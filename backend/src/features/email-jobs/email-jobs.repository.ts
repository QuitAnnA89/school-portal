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
  MAX_EMAIL_JOB_ATTEMPTS,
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
import type { EmailJobCompletion, EmailJobLease } from './interfaces/index.js';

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

  async retryJob(id: string, actorId: string) {
    return this.db.transaction(
      async (tx) => {
        const [job] = await tx
          .select({ userId: email_jobs.user_id })
          .from(email_jobs)
          .where(eq(email_jobs.id, id));
        if (job === undefined) {
          return 'not-found' as const;
        }

        await this.lockAccounts(tx, [actorId, job.userId]);
        const [actor] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, actorId), this.activeAdminCondition()));
        if (actor === undefined) {
          return 'forbidden' as const;
        }

        const [current] = await tx
          .select({ id: email_jobs.id })
          .from(email_jobs)
          .where(eq(email_jobs.id, id))
          .for('update');
        if (current === undefined) {
          return 'not-found' as const;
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
              exists(
                tx
                  .select({ id: users.id })
                  .from(users)
                  .where(this.currentTestRecipientCondition()),
              ),
            ),
          )
          .returning({ id: email_jobs.id });
        return queued.at(0) ?? ('retry-unavailable' as const);
      },
      { isolationLevel: 'read committed' },
    );
  }

  async claimNextJob() {
    return this.db.transaction(
      async (tx) => {
        const now = sql`statement_timestamp()`;
        const [job] = await tx
          .select({
            id: email_jobs.id,
            attempts: email_jobs.attempts,
            expired: sql<boolean>`${email_jobs.expires_at} <= ${now}`,
          })
          .from(email_jobs)
          .where(
            or(
              and(
                sql`${email_jobs.status} = 'pending'`,
                or(
                  lte(email_jobs.next_attempt_at, now),
                  lte(email_jobs.expires_at, now),
                ),
              ),
              and(
                sql`${email_jobs.status} = 'processing'`,
                lte(email_jobs.lease_until, now),
              ),
            ),
          )
          .orderBy(email_jobs.created_at, email_jobs.id)
          .limit(1)
          .for('update', { skipLocked: true });

        if (job === undefined) {
          return undefined;
        }
        if (job.expired || job.attempts >= MAX_EMAIL_JOB_ATTEMPTS) {
          const completion: EmailJobCompletion = job.expired
            ? { status: 'cancelled', errorCode: 'expired' }
            : { status: 'failed', errorCode: 'interrupted' };
          await tx
            .update(email_jobs)
            .set(this.getCompletionFields(completion))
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
        return { id: job.id, leaseId, attempts };
      },
      { isolationLevel: 'read committed' },
    );
  }

  async findDeliveryRecipient(job: EmailJobLease) {
    const [recipient] = await this.db
      .select({
        email: users.email,
        expired: sql<boolean>`${email_jobs.expires_at} <= statement_timestamp()`,
      })
      .from(email_jobs)
      .leftJoin(users, this.currentTestRecipientCondition())
      .where(and(this.leaseCondition(job), this.leaseIsCurrentCondition()));
    return recipient;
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
