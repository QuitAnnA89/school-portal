CREATE TABLE "staff_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"dismissed_by" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_teacher" boolean NOT NULL,
	"removed_deputy" boolean NOT NULL,
	CONSTRAINT "staff_dismissals_removed_roles" CHECK ("staff_dismissals"."removed_teacher" OR "staff_dismissals"."removed_deputy"),
	CONSTRAINT "staff_dismissals_no_self_dismissal" CHECK ("staff_dismissals"."user_id" <> "staff_dismissals"."dismissed_by")
);
--> statement-breakpoint
ALTER TABLE "staff_dismissals" ADD CONSTRAINT "staff_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_dismissals" ADD CONSTRAINT "staff_dismissals_dismissed_by_users_id_fk" FOREIGN KEY ("dismissed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_dismissals_user_id_idx" ON "staff_dismissals" USING btree ("user_id");