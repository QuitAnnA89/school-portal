CREATE TABLE "staff_rehires" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dismissal_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rehired_by" uuid NOT NULL,
	"rehired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_teacher" boolean NOT NULL,
	"granted_deputy" boolean NOT NULL,
	CONSTRAINT "staff_rehires_dismissal_id_unique" UNIQUE("dismissal_id"),
	CONSTRAINT "staff_rehires_granted_roles" CHECK ("staff_rehires"."granted_teacher" OR "staff_rehires"."granted_deputy"),
	CONSTRAINT "staff_rehires_no_self_rehire" CHECK ("staff_rehires"."user_id" <> "staff_rehires"."rehired_by")
);
--> statement-breakpoint
DROP INDEX "staff_dismissals_user_id_idx";--> statement-breakpoint
ALTER TABLE "staff_rehires" ADD CONSTRAINT "staff_rehires_rehired_by_users_id_fk" FOREIGN KEY ("rehired_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_dismissals_user_date_idx" ON "staff_dismissals" USING btree ("user_id","dismissed_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "staff_dismissals" ADD CONSTRAINT "staff_dismissals_id_user_id_unique" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "staff_rehires" ADD CONSTRAINT "staff_rehires_dismissal_user_fk" FOREIGN KEY ("dismissal_id","user_id") REFERENCES "public"."staff_dismissals"("id","user_id") ON DELETE no action ON UPDATE no action;
