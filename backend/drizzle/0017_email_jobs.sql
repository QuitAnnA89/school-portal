CREATE TYPE "public"."email_job_error_code" AS ENUM('temporary', 'permanent', 'configuration', 'expired', 'unavailable', 'interrupted');--> statement-breakpoint
CREATE TYPE "public"."email_job_kind" AS ENUM('test');--> statement-breakpoint
CREATE TYPE "public"."email_job_status" AS ENUM('pending', 'processing', 'sent', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "email_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "email_job_kind" DEFAULT 'test' NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "email_job_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '15 minutes' NOT NULL,
	"sent_at" timestamp with time zone,
	"error_code" "email_job_error_code",
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	CONSTRAINT "email_jobs_expiry_after_creation" CHECK ("email_jobs"."expires_at" > "email_jobs"."created_at"),
	CONSTRAINT "email_jobs_attempts_range" CHECK ("email_jobs"."attempts" BETWEEN 0 AND 4
        AND ("email_jobs"."status" <> 'pending' OR "email_jobs"."attempts" < 4)
        AND ("email_jobs"."status" NOT IN ('processing', 'sent', 'failed') OR "email_jobs"."attempts" > 0)),
	CONSTRAINT "email_jobs_pending_next_attempt" CHECK (("email_jobs"."status" = 'pending') = ("email_jobs"."next_attempt_at" IS NOT NULL)),
	CONSTRAINT "email_jobs_processing_lease" CHECK (("email_jobs"."status" = 'processing') = ("email_jobs"."lease_id" IS NOT NULL)
        AND ("email_jobs"."lease_id" IS NOT NULL) = ("email_jobs"."lease_until" IS NOT NULL)),
	CONSTRAINT "email_jobs_sent_time" CHECK (("email_jobs"."status" = 'sent') = ("email_jobs"."sent_at" IS NOT NULL)
        AND ("email_jobs"."sent_at" IS NULL OR "email_jobs"."sent_at" >= "email_jobs"."created_at")),
	CONSTRAINT "email_jobs_status_error_code" CHECK (CASE "email_jobs"."status"
        WHEN 'pending' THEN "email_jobs"."error_code" IS NULL OR "email_jobs"."error_code" = 'temporary'
        WHEN 'failed' THEN "email_jobs"."error_code" IS NOT NULL
          AND "email_jobs"."error_code" IN ('temporary', 'permanent', 'configuration', 'interrupted')
        WHEN 'cancelled' THEN "email_jobs"."error_code" IS NOT NULL
          AND "email_jobs"."error_code" IN ('expired', 'unavailable')
        ELSE "email_jobs"."error_code" IS NULL
      END)
);
--> statement-breakpoint
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_jobs_created_at_id_idx" ON "email_jobs" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_jobs_status_created_at_id_idx" ON "email_jobs" USING btree ("status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_jobs_pending_next_attempt_idx" ON "email_jobs" USING btree ("next_attempt_at","id") WHERE "email_jobs"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "email_jobs_processing_lease_until_idx" ON "email_jobs" USING btree ("lease_until","id") WHERE "email_jobs"."status" = 'processing';--> statement-breakpoint
CREATE INDEX "email_jobs_pending_expires_at_idx" ON "email_jobs" USING btree ("expires_at","id") WHERE "email_jobs"."status" = 'pending';