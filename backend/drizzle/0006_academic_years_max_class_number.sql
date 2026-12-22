ALTER TABLE "academic_years" ADD COLUMN "max_class_number" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
UPDATE "academic_years" AS "year"
SET "max_class_number" = "class_maximums"."max_class_number"
FROM (
  SELECT "academic_year_id", MAX("class_number") AS "max_class_number"
  FROM "classes"
  WHERE "class_number" > 7
  GROUP BY "academic_year_id"
) AS "class_maximums"
WHERE "year"."id" = "class_maximums"."academic_year_id";--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_max_class_number_range" CHECK ("academic_years"."max_class_number" BETWEEN 1 AND 11);
