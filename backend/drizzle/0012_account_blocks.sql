CREATE TABLE "account_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"blocked_by" uuid NOT NULL,
	"blocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unblocked_by" uuid,
	"unblocked_at" timestamp with time zone,
	CONSTRAINT "account_blocks_no_self_block" CHECK ("account_blocks"."user_id" <> "account_blocks"."blocked_by"),
	CONSTRAINT "account_blocks_no_self_unblock" CHECK ("account_blocks"."user_id" <> "account_blocks"."unblocked_by"),
	CONSTRAINT "account_blocks_unblock_pair" CHECK (("account_blocks"."unblocked_at" IS NULL) = ("account_blocks"."unblocked_by" IS NULL)),
	CONSTRAINT "account_blocks_chronology" CHECK ("account_blocks"."unblocked_at" >= "account_blocks"."blocked_at")
);
--> statement-breakpoint
ALTER TABLE "account_blocks" ADD CONSTRAINT "account_blocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_blocks" ADD CONSTRAINT "account_blocks_blocked_by_users_id_fk" FOREIGN KEY ("blocked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_blocks" ADD CONSTRAINT "account_blocks_unblocked_by_users_id_fk" FOREIGN KEY ("unblocked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_blocks_one_open_per_user" ON "account_blocks" USING btree ("user_id") WHERE "account_blocks"."unblocked_at" IS NULL;