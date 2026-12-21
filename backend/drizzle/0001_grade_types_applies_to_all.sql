ALTER TABLE "grade_types" ADD COLUMN "applies_to_all" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "grade_types"
SET "applies_to_all" = true
WHERE "name" IN ('Ответ на уроке', 'Контрольная', 'Проверочная');
