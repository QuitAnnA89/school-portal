ALTER TYPE "public"."email_job_kind" ADD VALUE 'reset_password';--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '15 minutes' NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "password_reset_tokens_id_user_id_unique" UNIQUE("id","user_id"),
	CONSTRAINT "password_reset_tokens_email_normalized" CHECK ("password_reset_tokens"."email" <> '' AND "password_reset_tokens"."email" = lower(trim("password_reset_tokens"."email"))
        AND translate("password_reset_tokens"."email", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'),
	CONSTRAINT "password_reset_tokens_hash_format" CHECK ("password_reset_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "password_reset_tokens_time" CHECK ("password_reset_tokens"."expires_at" > "password_reset_tokens"."created_at"
        AND ("password_reset_tokens"."used_at" IS NULL OR ("password_reset_tokens"."used_at" >= "password_reset_tokens"."created_at" AND "password_reset_tokens"."used_at" < "password_reset_tokens"."expires_at"))
        AND ("password_reset_tokens"."revoked_at" IS NULL OR "password_reset_tokens"."revoked_at" >= "password_reset_tokens"."created_at")
        AND ("password_reset_tokens"."used_at" IS NULL OR "password_reset_tokens"."revoked_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "email_jobs" DROP CONSTRAINT "email_jobs_verification_kind";--> statement-breakpoint
ALTER TABLE "email_jobs" ADD COLUMN "reset_id" uuid;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "password_reset_tokens_one_open" ON "password_reset_tokens" USING btree ("user_id") WHERE "password_reset_tokens"."used_at" IS NULL AND "password_reset_tokens"."revoked_at" IS NULL;--> statement-breakpoint
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_reset_owner_fk" FOREIGN KEY ("reset_id","user_id") REFERENCES "public"."password_reset_tokens"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_verification_kind" CHECK (("email_jobs"."kind"::text IN ('verify_email', 'email_changed')) = ("email_jobs"."verification_id" IS NOT NULL)
        AND ("email_jobs"."kind"::text = 'reset_password') = ("email_jobs"."reset_id" IS NOT NULL));
