ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "login" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_login_unique" UNIQUE("login");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_email_not_empty" CHECK ("users"."email" IS NULL OR "users"."email" <> '');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_email_trimmed" CHECK (translate("users"."email", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_login_not_empty" CHECK ("users"."login" IS NULL OR "users"."login" <> '');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_login_format" CHECK ("users"."login" COLLATE "C" ~ '^[a-z0-9.]*$');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_one_identifier" CHECK (("users"."email" IS NOT NULL) <> ("users"."login" IS NOT NULL));