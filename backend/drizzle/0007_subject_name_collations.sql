LOCK TABLE "subjects" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
DECLARE
	duplicate_ids integer[];
BEGIN
	IF pg_catalog.to_regcollation('pg_catalog."ru-x-icu"') IS NULL THEN
		RAISE EXCEPTION 'Для сортировки предметов требуется pg_catalog."ru-x-icu". Миграция отменена.';
	END IF;

	SELECT array_agg("id" ORDER BY "id")
	INTO duplicate_ids
	FROM "subjects"
	GROUP BY lower("name" COLLATE pg_catalog.pg_unicode_fast)
	HAVING count(*) > 1
	ORDER BY min("id")
	LIMIT 1;

	IF duplicate_ids IS NOT NULL THEN
		RAISE EXCEPTION 'Есть предметы с одинаковыми названиями без учёта регистра. Миграция отменена.'
			USING DETAIL = format('ID предметов: %s.', array_to_string(duplicate_ids, ', '));
	END IF;
END;
$$;
--> statement-breakpoint
DROP INDEX "subjects_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_name_unique" ON "subjects" USING btree (lower("name" COLLATE pg_catalog.pg_unicode_fast));
