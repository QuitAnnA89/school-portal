import { DB, type Database } from '@/infrastructure/db/index.js';
import {
  grade_type_subjects,
  grade_types,
  lowerSubjectName,
  subjects,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { gradeTypes, initialAssignments, subjectNames } from './school-data.js';

@Injectable()
export class SchoolSeedRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async seed() {
    return this.db.transaction(async (tx) => {
      // Два одновременных запуска должны проверить справочник по очереди.
      await tx.execute(
        sql`LOCK TABLE ${grade_types} IN SHARE ROW EXCLUSIVE MODE`,
      );
      const existing = await tx
        .select({
          name: grade_types.name,
          weight: grade_types.weight,
          is_paired: grade_types.is_paired,
          applies_to_all: grade_types.applies_to_all,
        })
        .from(grade_types);

      // Типы фиксированы, а предметы и привязки после загрузки меняет школа.
      if (existing.length > 0) {
        const matches = gradeTypes.every((type) =>
          existing.some(
            (row) =>
              row.name === type.name &&
              row.weight === type.weight &&
              row.is_paired === type.is_paired &&
              row.applies_to_all === type.applies_to_all,
          ),
        );
        if (existing.length !== gradeTypes.length || !matches) {
          throw new Error(
            'Существующие типы работ расходятся со справочником школы. Загрузка отменена.',
          );
        }
        return 'already-seeded' as const;
      }

      await tx
        .insert(subjects)
        .values(subjectNames.map((name) => ({ name })))
        .onConflictDoNothing();
      const seedName = sql<string>`seed_subjects.name`;
      const seedNames = sql.join(
        subjectNames.map((name) => sql`(${name}::text)`),
        sql`, `,
      );
      const rows = await tx
        .select({ id: subjects.id, name: seedName })
        .from(subjects)
        .innerJoin(
          sql`(VALUES ${seedNames}) AS seed_subjects(name)`,
          eq(lowerSubjectName(subjects.name), lowerSubjectName(seedName)),
        )
        .for('share', { of: subjects });
      if (rows.length !== subjectNames.length) {
        throw new Error(
          'Не удалось сопоставить все предметы школы. Загрузка отменена.',
        );
      }

      const types = await tx.insert(grade_types).values(gradeTypes).returning({
        id: grade_types.id,
        name: grade_types.name,
      });
      const pairs = initialAssignments.flatMap((assignment) => {
        const subject = rows.find((row) => row.name === assignment.subject);
        if (!subject) {
          throw new Error(`Не найден предмет «${assignment.subject}».`);
        }
        return assignment.types.map((name) => {
          const type = types.find((row) => row.name === name);
          if (!type) {
            throw new Error(`Не найден тип работы «${name}».`);
          }
          return { subject_id: subject.id, grade_type_id: type.id };
        });
      });
      await tx.insert(grade_type_subjects).values(pairs);
      return 'seeded' as const;
    });
  }
}
