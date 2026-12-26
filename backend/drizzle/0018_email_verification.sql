ALTER TYPE "public"."email_job_kind" ADD VALUE 'verify_email';--> statement-breakpoint
ALTER TYPE "public"."email_job_kind" ADD VALUE 'email_changed';--> statement-breakpoint
CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"previous_email" text NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '15 minutes' NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "email_verification_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "email_verification_tokens_id_user_id_unique" UNIQUE("id","user_id"),
	CONSTRAINT "email_verification_tokens_email_normalized" CHECK ("email_verification_tokens"."email" <> '' AND "email_verification_tokens"."email" = lower(trim("email_verification_tokens"."email"))
        AND translate("email_verification_tokens"."email", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'
        AND "email_verification_tokens"."previous_email" <> '' AND "email_verification_tokens"."previous_email" = lower(trim("email_verification_tokens"."previous_email"))
        AND translate("email_verification_tokens"."previous_email", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'),
	CONSTRAINT "email_verification_tokens_hash_format" CHECK ("email_verification_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "email_verification_tokens_time" CHECK ("email_verification_tokens"."expires_at" > "email_verification_tokens"."created_at"
        AND ("email_verification_tokens"."used_at" IS NULL OR ("email_verification_tokens"."used_at" >= "email_verification_tokens"."created_at" AND "email_verification_tokens"."used_at" < "email_verification_tokens"."expires_at"))
        AND ("email_verification_tokens"."revoked_at" IS NULL OR "email_verification_tokens"."revoked_at" >= "email_verification_tokens"."created_at")
        AND ("email_verification_tokens"."used_at" IS NULL OR "email_verification_tokens"."revoked_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "email_jobs" ADD COLUMN "verification_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_verification_tokens_one_open" ON "email_verification_tokens" USING btree ("user_id") WHERE "email_verification_tokens"."used_at" IS NULL AND "email_verification_tokens"."revoked_at" IS NULL;--> statement-breakpoint
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_verification_owner_fk" FOREIGN KEY ("verification_id","user_id") REFERENCES "public"."email_verification_tokens"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_verification_kind" CHECK (("email_jobs"."kind" = 'test') = ("email_jobs"."verification_id" IS NULL));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_verified_email_present" CHECK ("users"."email_verified_at" IS NULL OR "users"."email" IS NOT NULL);