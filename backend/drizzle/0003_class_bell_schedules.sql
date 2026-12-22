CREATE TYPE "public"."bell_block_types" AS ENUM('lesson', 'extra', 'break', 'lunch');--> statement-breakpoint
CREATE TABLE "bell_blocks" (
	"schedule_id" integer NOT NULL,
	"position" integer NOT NULL,
	"type" "bell_block_types" NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	CONSTRAINT "bell_blocks_schedule_id_position_pk" PRIMARY KEY("schedule_id","position"),
	CONSTRAINT "bell_blocks_position_range" CHECK ("bell_blocks"."position" BETWEEN 1 AND 100),
	CONSTRAINT "bell_blocks_start_time_less_than_end_time" CHECK ("bell_blocks"."start_time" < "bell_blocks"."end_time"),
	CONSTRAINT "bell_blocks_time_minute_precision" CHECK (EXTRACT(SECOND FROM "bell_blocks"."start_time") = 0 AND
        EXTRACT(SECOND FROM "bell_blocks"."end_time") = 0),
	CONSTRAINT "bell_blocks_end_time_before_midnight" CHECK ("bell_blocks"."end_time" < TIME '24:00')
);
--> statement-breakpoint
CREATE TABLE "bell_schedules" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bell_schedules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"class_id" uuid NOT NULL,
	"weekday" "weekdays" NOT NULL,
	"effective_from" date NOT NULL,
	"one_off" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bell_schedules_class_day_date_one_off_unique" UNIQUE("class_id","weekday","effective_from","one_off"),
	CONSTRAINT "bell_schedules_weekday_school_days" CHECK ("bell_schedules"."weekday" BETWEEN 'monday' AND 'friday'),
	CONSTRAINT "bell_schedules_one_off_weekday_matches_date" CHECK (NOT "bell_schedules"."one_off" OR "bell_schedules"."weekday" IS NOT DISTINCT FROM
        (enum_range(NULL::weekdays))[EXTRACT(ISODOW FROM "bell_schedules"."effective_from")::integer])
);
--> statement-breakpoint
ALTER TABLE "bell_blocks" ADD CONSTRAINT "bell_blocks_schedule_id_bell_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."bell_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bell_schedules" ADD CONSTRAINT "bell_schedules_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE no action ON UPDATE no action;