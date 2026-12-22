CREATE TYPE "public"."academic_year_statuses" AS ENUM('draft', 'current', 'closed');--> statement-breakpoint
CREATE TYPE "public"."roles" AS ENUM('admin', 'student', 'teacher', 'director', 'deputy', 'parent');--> statement-breakpoint
CREATE TYPE "public"."school_break_types" AS ENUM('vacation', 'holiday');--> statement-breakpoint
CREATE TYPE "public"."weekdays" AS ENUM('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday');--> statement-breakpoint
CREATE TABLE "academic_years" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "academic_years_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"start_year" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "academic_year_statuses" DEFAULT 'draft' NOT NULL,
	CONSTRAINT "academic_years_start_year_unique" UNIQUE("start_year"),
	CONSTRAINT "academic_years_start_year_range" CHECK ("academic_years"."start_year" BETWEEN 2001 AND 2100)
);
--> statement-breakpoint
CREATE TABLE "bell_times" (
	"lesson_number" integer PRIMARY KEY NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bell_times_start_time_less_than_end_time" CHECK ("bell_times"."start_time" < "bell_times"."end_time"),
	CONSTRAINT "bell_times_lesson_number_range" CHECK ("bell_times"."lesson_number" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "class_subjects" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "class_subjects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"class_id" uuid NOT NULL,
	"subject_id" integer NOT NULL,
	"teacher_id" uuid,
	"lessons_per_week" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "class_subjects_lessons_per_week_range" CHECK ("class_subjects"."lessons_per_week" BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"class_number" integer NOT NULL,
	"academic_year_id" integer NOT NULL,
	"homeroom_teacher_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classes_number_year_unique" UNIQUE("class_number","academic_year_id"),
	CONSTRAINT "classes_homeroom_teacher_year_unique" UNIQUE("homeroom_teacher_id","academic_year_id"),
	CONSTRAINT "classes_class_number_range" CHECK ("classes"."class_number" BETWEEN 1 AND 11)
);
--> statement-breakpoint
CREATE TABLE "grade_type_subjects" (
	"grade_type_id" integer NOT NULL,
	"subject_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_type_subjects_grade_type_id_subject_id_pk" PRIMARY KEY("grade_type_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "grade_types" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "grade_types_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"weight" integer NOT NULL,
	"is_paired" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_types_name_unique" UNIQUE("name"),
	CONSTRAINT "grade_types_weight_greater_than_zero" CHECK ("grade_types"."weight" > 0)
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "school_breaks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "school_breaks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"academic_year_id" integer NOT NULL,
	"type" "school_break_types" NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_breaks_end_after_start" CHECK ("school_breaks"."start_date" <= "school_breaks"."end_date")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"remember_me" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sessions_expires_after_created" CHECK ("sessions"."expires_at" > "sessions"."created_at"),
	CONSTRAINT "sessions_last_activity_range" CHECK ("sessions"."last_activity_at" >= "sessions"."created_at" AND "sessions"."last_activity_at" < "sessions"."expires_at"),
	CONSTRAINT "sessions_revoked_after_created" CHECK ("sessions"."revoked_at" IS NULL OR "sessions"."revoked_at" >= "sessions"."created_at")
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "subjects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subjects_name_length" CHECK (char_length("subjects"."name") BETWEEN 1 AND 100),
	CONSTRAINT "subjects_name_trimmed" CHECK (translate("subjects"."name", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$')
);
--> statement-breakpoint
CREATE TABLE "terms" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "terms_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"number" integer NOT NULL,
	"academic_year_id" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terms_number_range" CHECK ("terms"."number" BETWEEN 1 AND 3),
	CONSTRAINT "terms_start_date_less_than_end_date" CHECK ("terms"."start_date" < "terms"."end_date")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"login" text,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"middle_name" text,
	"last_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_login_unique" UNIQUE("login"),
	CONSTRAINT "users_email_normalized" CHECK ("users"."email" = lower(trim("users"."email"))),
	CONSTRAINT "users_email_not_empty" CHECK ("users"."email" IS NULL OR "users"."email" <> ''),
	CONSTRAINT "users_email_trimmed" CHECK (translate("users"."email", U&'\0085\FEFF', 'x ') COLLATE pg_unicode_fast !~ '^[[:space:]]|[[:space:]]$'),
	CONSTRAINT "users_login_not_empty" CHECK ("users"."login" IS NULL OR "users"."login" <> ''),
	CONSTRAINT "users_login_format" CHECK ("users"."login" COLLATE "C" ~ '^[a-z0-9.]*$'),
	CONSTRAINT "users_one_identifier" CHECK (("users"."email" IS NOT NULL) <> ("users"."login" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "users_roles" (
	"user_id" uuid NOT NULL,
	"role" "roles" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_roles_user_id_role_pk" PRIMARY KEY("user_id","role")
);
--> statement-breakpoint
CREATE TABLE "visiting_teacher_days" (
	"teacher_id" uuid NOT NULL,
	"weekday" "weekdays" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visiting_teacher_days_teacher_id_weekday_pk" PRIMARY KEY("teacher_id","weekday")
);
--> statement-breakpoint
CREATE TABLE "visiting_teachers" (
	"teacher_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_teacher_id_users_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_academic_year_id_academic_years_id_fk" FOREIGN KEY ("academic_year_id") REFERENCES "public"."academic_years"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_homeroom_teacher_id_users_id_fk" FOREIGN KEY ("homeroom_teacher_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_type_subjects" ADD CONSTRAINT "grade_type_subjects_grade_type_id_grade_types_id_fk" FOREIGN KEY ("grade_type_id") REFERENCES "public"."grade_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_type_subjects" ADD CONSTRAINT "grade_type_subjects_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_breaks" ADD CONSTRAINT "school_breaks_academic_year_id_academic_years_id_fk" FOREIGN KEY ("academic_year_id") REFERENCES "public"."academic_years"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_academic_year_id_academic_years_id_fk" FOREIGN KEY ("academic_year_id") REFERENCES "public"."academic_years"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users_roles" ADD CONSTRAINT "users_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visiting_teacher_days" ADD CONSTRAINT "visiting_teacher_days_teacher_id_visiting_teachers_teacher_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."visiting_teachers"("teacher_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visiting_teachers" ADD CONSTRAINT "visiting_teachers_teacher_id_users_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_draft_year" ON "academic_years" USING btree ("status") WHERE "academic_years"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "one_current_year" ON "academic_years" USING btree ("status") WHERE "academic_years"."status" = 'current';--> statement-breakpoint
CREATE UNIQUE INDEX "class_subjects_class_id_subject_id_unique" ON "class_subjects" USING btree ("class_id","subject_id");--> statement-breakpoint
CREATE INDEX "class_subjects_teacher_id" ON "class_subjects" USING btree ("teacher_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_session_id_idx" ON "refresh_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_tokens_one_active_per_session" ON "refresh_tokens" USING btree ("session_id") WHERE "refresh_tokens"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_name_unique" ON "subjects" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "terms_academic_year_id_number_unique" ON "terms" USING btree ("academic_year_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "one_director" ON "users_roles" USING btree ("role") WHERE "users_roles"."role" = 'director';