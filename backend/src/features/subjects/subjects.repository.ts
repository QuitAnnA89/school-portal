import {
  DB,
  type Database,
  type Transaction,
} from '@/infrastructure/db/index.js';
import {
  grade_type_subjects,
  grade_types,
  subjectNameOrder,
  subjects,
  type NewSubject,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';

@Injectable()
export class SubjectsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findAll() {
    return this.db
      .select(this.getSubjectFields())
      .from(subjects)
      .orderBy(asc(subjectNameOrder));
  }

  async findById(id: number) {
    const rows = await this.db
      .select(this.getSubjectFields())
      .from(subjects)
      .where(eq(subjects.id, id));

    return rows.at(0);
  }

  async create(data: Pick<NewSubject, 'name'>, gradeTypeIds: number[] = []) {
    if (gradeTypeIds.length === 0) {
      return this.insertSubject(data);
    }

    return this.db.transaction(async (tx) => {
      if (!(await this.lockAndCheckAdditionalGradeTypes(tx, gradeTypeIds))) {
        return 'invalid-grade-types' as const;
      }

      const created = await this.insertSubject(data, tx);
      await this.insertGradeTypeLinks(tx, created.id, gradeTypeIds);
      return created;
    });
  }

  async update(id: number, name: string | undefined, gradeTypeIds?: number[]) {
    if (gradeTypeIds === undefined) {
      const rows = await this.db
        .update(subjects)
        .set({ name })
        .where(eq(subjects.id, id))
        .returning(this.getSubjectFields());
      return rows.at(0);
    }

    return this.db.transaction(async (tx) => {
      const [subject] = await tx
        .select(this.getSubjectFields())
        .from(subjects)
        .where(eq(subjects.id, id))
        .for('update');
      if (subject === undefined) {
        return undefined;
      }

      if (
        gradeTypeIds.length > 0 &&
        !(await this.lockAndCheckAdditionalGradeTypes(tx, gradeTypeIds))
      ) {
        return 'invalid-grade-types' as const;
      }

      if (name !== undefined) {
        await tx.update(subjects).set({ name }).where(eq(subjects.id, id));
      }
      await tx
        .delete(grade_type_subjects)
        .where(eq(grade_type_subjects.subject_id, id));
      if (gradeTypeIds.length > 0) {
        await this.insertGradeTypeLinks(tx, id, gradeTypeIds);
      }

      return { id: subject.id, name: name ?? subject.name };
    });
  }

  async delete(id: number) {
    const rows = await this.db
      .delete(subjects)
      .where(eq(subjects.id, id))
      .returning({ id: subjects.id });

    return rows.at(0);
  }

  private getSubjectFields() {
    return { id: subjects.id, name: subjects.name };
  }

  private async insertSubject(
    data: Pick<NewSubject, 'name'>,
    tx?: Transaction,
  ) {
    const db = tx ?? this.db;
    const [created] = await db
      .insert(subjects)
      .values(data)
      .returning(this.getSubjectFields());
    return created;
  }

  private async lockAndCheckAdditionalGradeTypes(
    tx: Transaction,
    gradeTypeIds: number[],
  ) {
    const available = await tx
      .select({ id: grade_types.id })
      .from(grade_types)
      .where(
        and(
          eq(grade_types.applies_to_all, false),
          inArray(grade_types.id, gradeTypeIds),
        ),
      )
      .orderBy(asc(grade_types.id))
      .for('share');
    return available.length === gradeTypeIds.length;
  }

  private async insertGradeTypeLinks(
    tx: Transaction,
    subjectId: number,
    gradeTypeIds: number[],
  ) {
    await tx.insert(grade_type_subjects).values(
      gradeTypeIds.map((gradeTypeId) => ({
        grade_type_id: gradeTypeId,
        subject_id: subjectId,
      })),
    );
  }
}
