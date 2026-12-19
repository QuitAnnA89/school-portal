import { DB, type Database } from '@/infrastructure/db/db.module.js';
import { subjects, type NewSubject } from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';

@Injectable()
export class SubjectsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findAll() {
    return this.db
      .select({
        id: subjects.id,
        name: subjects.name,
      })
      .from(subjects)
      .orderBy(asc(sql`lower(${subjects.name})`));
  }

  async findById(id: number) {
    const rows = await this.db
      .select({
        id: subjects.id,
        name: subjects.name,
      })
      .from(subjects)
      .where(eq(subjects.id, id));

    return rows.at(0);
  }

  async create(data: Pick<NewSubject, 'name'>) {
    const [created] = await this.db.insert(subjects).values(data).returning({
      id: subjects.id,
      name: subjects.name,
    });

    return created;
  }

  async update(id: number, data: Pick<NewSubject, 'name'>) {
    const rows = await this.db
      .update(subjects)
      .set(data)
      .where(eq(subjects.id, id))
      .returning({
        id: subjects.id,
        name: subjects.name,
      });

    return rows.at(0);
  }

  async delete(id: number) {
    const rows = await this.db
      .delete(subjects)
      .where(eq(subjects.id, id))
      .returning({ id: subjects.id });

    return rows.at(0);
  }
}
