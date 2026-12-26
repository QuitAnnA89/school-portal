import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { email_verification_tokens } from './email-verification-tokens.js';
import { password_reset_tokens } from './password-reset-tokens.js';
import { users } from './users.js';

export const MAX_EMAIL_JOB_ATTEMPTS = 4;

export const emailJobKindEnum = pgEnum('email_job_kind', [
  'test',
  'verify_email',
  'email_changed',
  'reset_password',
]);
export const emailJobStatusEnum = pgEnum('email_job_status', [
  'pending',
  'processing',
  'sent',
  'failed',
  'cancelled',
]);
export const emailJobErrorCodeEnum = pgEnum('email_job_error_code', [
  'temporary',
  'permanent',
  'configuration',
  'expired',
  'unavailable',
  'interrupted',
]);

export const email_jobs = pgTable(
  'email_jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: emailJobKindEnum().notNull().default('test'),
    verification_id: uuid(),
    reset_id: uuid(),
    user_id: uuid()
      .notNull()
      .references(() => users.id),
    status: emailJobStatusEnum().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    created_at: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp()`),
    next_attempt_at: timestamp({ withTimezone: true }),
    expires_at: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp() + interval '15 minutes'`),
    sent_at: timestamp({ withTimezone: true }),
    error_code: emailJobErrorCodeEnum(),
    lease_id: uuid(),
    lease_until: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'email_jobs_verification_owner_fk',
      columns: [t.verification_id, t.user_id],
      foreignColumns: [
        email_verification_tokens.id,
        email_verification_tokens.user_id,
      ],
    }),
    foreignKey({
      name: 'email_jobs_reset_owner_fk',
      columns: [t.reset_id, t.user_id],
      foreignColumns: [password_reset_tokens.id, password_reset_tokens.user_id],
    }),
    // При чистой установке новые значения enum добавляются в той же транзакции.
    check(
      'email_jobs_verification_kind',
      sql`(${t.kind}::text IN ('verify_email', 'email_changed')) = (${t.verification_id} IS NOT NULL)
        AND (${t.kind}::text = 'reset_password') = (${t.reset_id} IS NOT NULL)`,
    ),
    index('email_jobs_created_at_id_idx').on(t.created_at.desc(), t.id.desc()),
    index('email_jobs_status_created_at_id_idx').on(
      t.status,
      t.created_at.desc(),
      t.id.desc(),
    ),
    index('email_jobs_pending_next_attempt_idx')
      .on(t.next_attempt_at, t.id)
      .where(sql`${t.status} = 'pending'`),
    index('email_jobs_processing_lease_until_idx')
      .on(t.lease_until, t.id)
      .where(sql`${t.status} = 'processing'`),
    index('email_jobs_pending_expires_at_idx')
      .on(t.expires_at, t.id)
      .where(sql`${t.status} = 'pending'`),
    check(
      'email_jobs_expiry_after_creation',
      sql`${t.expires_at} > ${t.created_at}`,
    ),
    check(
      'email_jobs_attempts_range',
      sql`${t.attempts} BETWEEN 0 AND ${sql.raw(String(MAX_EMAIL_JOB_ATTEMPTS))}
        AND (${t.status} <> 'pending' OR ${t.attempts} < ${sql.raw(String(MAX_EMAIL_JOB_ATTEMPTS))})
        AND (${t.status} NOT IN ('processing', 'sent', 'failed') OR ${t.attempts} > 0)`,
    ),
    check(
      'email_jobs_pending_next_attempt',
      sql`(${t.status} = 'pending') = (${t.next_attempt_at} IS NOT NULL)`,
    ),
    check(
      'email_jobs_processing_lease',
      sql`(${t.status} = 'processing') = (${t.lease_id} IS NOT NULL)
        AND (${t.lease_id} IS NOT NULL) = (${t.lease_until} IS NOT NULL)`,
    ),
    check(
      'email_jobs_sent_time',
      sql`(${t.status} = 'sent') = (${t.sent_at} IS NOT NULL)
        AND (${t.sent_at} IS NULL OR ${t.sent_at} >= ${t.created_at})`,
    ),
    check(
      'email_jobs_status_error_code',
      sql`CASE ${t.status}
        WHEN 'pending' THEN ${t.error_code} IS NULL OR ${t.error_code} = 'temporary'
        WHEN 'failed' THEN ${t.error_code} IS NOT NULL
          AND ${t.error_code} IN ('temporary', 'permanent', 'configuration', 'interrupted')
        WHEN 'cancelled' THEN ${t.error_code} IS NOT NULL
          AND ${t.error_code} IN ('expired', 'unavailable')
        ELSE ${t.error_code} IS NULL
      END`,
    ),
  ],
);

export type EmailJob = typeof email_jobs.$inferSelect;
export type NewEmailJob = typeof email_jobs.$inferInsert;
