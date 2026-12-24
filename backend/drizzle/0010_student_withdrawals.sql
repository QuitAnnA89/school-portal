CREATE TABLE "student_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"class_student_id" uuid NOT NULL,
	"withdrawal_date" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"new_class_student_id" uuid,
	CONSTRAINT "student_withdrawals_resolution_pair" CHECK (("student_withdrawals"."resolved_at" IS NULL) = ("student_withdrawals"."resolved_by" IS NULL)),
	CONSTRAINT "student_withdrawals_new_period_requires_resolution" CHECK ("student_withdrawals"."new_class_student_id" IS NULL OR ("student_withdrawals"."resolved_at" IS NOT NULL AND "student_withdrawals"."new_class_student_id" <> "student_withdrawals"."class_student_id"))
);
--> statement-breakpoint
ALTER TABLE "student_withdrawals" ADD CONSTRAINT "student_withdrawals_class_student_id_class_students_id_fk" FOREIGN KEY ("class_student_id") REFERENCES "public"."class_students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_withdrawals" ADD CONSTRAINT "student_withdrawals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_withdrawals" ADD CONSTRAINT "student_withdrawals_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_withdrawals" ADD CONSTRAINT "student_withdrawals_new_class_student_id_class_students_id_fk" FOREIGN KEY ("new_class_student_id") REFERENCES "public"."class_students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "student_withdrawals_class_student_id_idx" ON "student_withdrawals" USING btree ("class_student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_withdrawals_one_unresolved_per_period" ON "student_withdrawals" USING btree ("class_student_id") WHERE "student_withdrawals"."resolved_at" IS NULL;