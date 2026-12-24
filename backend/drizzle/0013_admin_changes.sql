CREATE TYPE "public"."admin_change_actions" AS ENUM('add', 'transfer');--> statement-breakpoint
CREATE TABLE "admin_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" "admin_change_actions" NOT NULL,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "admin_changes_distinct_users" CHECK ("admin_changes"."sender_id" <> "admin_changes"."recipient_id"),
	CONSTRAINT "admin_changes_action_state" CHECK (("admin_changes"."action" = 'add' AND "admin_changes"."accepted_at" IS NOT NULL AND "admin_changes"."accepted_at" = "admin_changes"."created_at" AND "admin_changes"."cancelled_at" IS NULL)
        OR ("admin_changes"."action" = 'transfer' AND ("admin_changes"."accepted_at" IS NULL OR "admin_changes"."cancelled_at" IS NULL))),
	CONSTRAINT "admin_changes_chronology" CHECK (("admin_changes"."accepted_at" IS NULL OR "admin_changes"."accepted_at" >= "admin_changes"."created_at")
        AND ("admin_changes"."cancelled_at" IS NULL OR "admin_changes"."cancelled_at" >= "admin_changes"."created_at"))
);
--> statement-breakpoint
ALTER TABLE "admin_changes" ADD CONSTRAINT "admin_changes_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_changes" ADD CONSTRAINT "admin_changes_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_changes_sender_id_idx" ON "admin_changes" USING btree ("sender_id");--> statement-breakpoint
CREATE INDEX "admin_changes_recipient_id_idx" ON "admin_changes" USING btree ("recipient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_changes_one_pending_per_sender" ON "admin_changes" USING btree ("sender_id") WHERE "admin_changes"."action" = 'transfer' AND "admin_changes"."accepted_at" IS NULL AND "admin_changes"."cancelled_at" IS NULL;