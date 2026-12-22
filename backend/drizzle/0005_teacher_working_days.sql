CREATE TABLE "teacher_working_days" (
	"teacher_id" uuid NOT NULL,
	"weekday" "weekdays" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_working_days_teacher_id_weekday_pk" PRIMARY KEY("teacher_id","weekday"),
	CONSTRAINT "teacher_working_days_weekday_school_days" CHECK ("teacher_working_days"."weekday" BETWEEN 'monday' AND 'friday')
);
--> statement-breakpoint
ALTER TABLE "teacher_working_days" ADD CONSTRAINT "teacher_working_days_teacher_id_users_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
LOCK TABLE "visiting_teacher_days", "visiting_teachers" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE "users_roles" IN SHARE MODE;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM "visiting_teachers" AS visiting
		WHERE NOT EXISTS (
			SELECT 1
			FROM "users_roles" AS roles
			WHERE roles."user_id" = visiting."teacher_id" AND roles."role" = 'teacher'
		)
	) THEN
		RAISE EXCEPTION 'В visiting_teachers есть пользователи без роли teacher';
	END IF;
END;
$$;
--> statement-breakpoint
INSERT INTO "teacher_working_days" ("teacher_id", "weekday", "created_at")
SELECT "teacher_id", "weekday", "created_at"
FROM "visiting_teacher_days";
--> statement-breakpoint
INSERT INTO "teacher_working_days" ("teacher_id", "weekday")
SELECT roles."user_id", days."weekday"
FROM "users_roles" AS roles
CROSS JOIN unnest(enum_range('monday'::"weekdays", 'friday'::"weekdays")) AS days("weekday")
WHERE roles."role" = 'teacher'
	AND NOT EXISTS (
		SELECT 1
		FROM "visiting_teachers" AS visiting
		WHERE visiting."teacher_id" = roles."user_id"
	);
--> statement-breakpoint
DROP TABLE "visiting_teacher_days";
--> statement-breakpoint
DROP TABLE "visiting_teachers";
