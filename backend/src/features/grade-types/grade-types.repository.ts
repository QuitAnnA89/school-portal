import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  grade_type_subjects,
  grade_types,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, exists, or, sql } from 'drizzle-orm';

@Injectable()
export class GradeTypesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findAll(subjectId: number | undefined, additionalOnly: boolean) {
    const subjectFilter =
      subjectId === undefined
        ? undefined
        : or(
            eq(grade_types.applies_to_all, true),
            exists(
              this.db
                .select({ one: sql`1` })
                .from(grade_type_subjects)
                .where(
                  and(
                    eq(grade_type_subjects.grade_type_id, grade_types.id),
                    eq(grade_type_subjects.subject_id, subjectId),
                  ),
                ),
            ),
          );

    return this.db
      .select({
        id: grade_types.id,
        name: grade_types.name,
        is_paired: grade_types.is_paired,
      })
      .from(grade_types)
      .where(
        and(
          subjectFilter,
          additionalOnly ? eq(grade_types.applies_to_all, false) : undefined,
        ),
      )
      .orderBy(asc(grade_types.id));
  }
}
