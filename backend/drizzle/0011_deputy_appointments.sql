CREATE TABLE "deputy_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"previous_user_id" uuid,
	"start_date" date,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deputy_appointments_distinct_actor" CHECK ("deputy_appointments"."user_id" <> "deputy_appointments"."actor_id"),
	CONSTRAINT "deputy_appointments_distinct_previous" CHECK ("deputy_appointments"."previous_user_id" IS NULL OR "deputy_appointments"."previous_user_id" <> "deputy_appointments"."user_id"),
	CONSTRAINT "deputy_appointments_dates" CHECK (("deputy_appointments"."start_date" IS NULL AND "deputy_appointments"."end_date" IS NULL) OR
          ("deputy_appointments"."previous_user_id" IS NULL AND "deputy_appointments"."start_date" IS NOT NULL AND "deputy_appointments"."end_date" IS NOT NULL AND "deputy_appointments"."start_date" <= "deputy_appointments"."end_date"))
);
--> statement-breakpoint
ALTER TABLE "users_roles" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "users_roles" ADD COLUMN "end_date" date;--> statement-breakpoint
ALTER TABLE "deputy_appointments" ADD CONSTRAINT "deputy_appointments_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deputy_appointments" ADD CONSTRAINT "deputy_appointments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deputy_appointments" ADD CONSTRAINT "deputy_appointments_previous_user_id_users_id_fk" FOREIGN KEY ("previous_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deputy_appointments_user_id_idx" ON "deputy_appointments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "deputy_appointments_previous_user_id_idx" ON "deputy_appointments" USING btree ("previous_user_id");--> statement-breakpoint
ALTER TABLE "users_roles" ADD CONSTRAINT "users_roles_deputy_dates" CHECK (("users_roles"."start_date" IS NULL AND "users_roles"."end_date" IS NULL) OR
          ("users_roles"."role" = 'deputy' AND "users_roles"."start_date" IS NOT NULL AND "users_roles"."end_date" IS NOT NULL AND "users_roles"."start_date" <= "users_roles"."end_date"));