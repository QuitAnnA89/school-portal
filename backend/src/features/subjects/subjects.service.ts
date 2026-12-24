import type { Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CreateSubjectDto, UpdateSubjectDto } from './dto/index.js';
import type { SubjectResponse } from './interfaces/index.js';
import { SubjectsRepository } from './subjects.repository.js';

@Injectable()
export class SubjectsService {
  constructor(private readonly subjectsRepository: SubjectsRepository) {}

  async getAll(): Promise<SubjectResponse[]> {
    const rows = await this.subjectsRepository.findAll();
    return rows.map((row) => ({ id: row.id, name: row.name }));
  }

  async getById(id: number): Promise<SubjectResponse | undefined> {
    const subject = await this.subjectsRepository.findById(id);
    if (subject === undefined) {
      return undefined;
    }
    return { id: subject.id, name: subject.name };
  }

  async create(
    { name, additionalGradeTypeIds }: CreateSubjectDto,
    roles: Role[],
    actorId: string,
  ): Promise<SubjectResponse> {
    if (
      additionalGradeTypeIds !== undefined &&
      !roles.includes('director') &&
      !roles.includes('deputy')
    ) {
      throw new ForbiddenException(
        'Менять типы работ предмета могут только завуч и директор',
      );
    }

    const created = await this.subjectsRepository.create(
      { name },
      actorId,
      additionalGradeTypeIds,
    );
    if (created === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (created === 'invalid-grade-types') {
      throw new BadRequestException('Недопустимый дополнительный тип работы');
    }
    return { id: created.id, name: created.name };
  }

  async update(
    id: number,
    { name, additionalGradeTypeIds }: UpdateSubjectDto,
    roles: Role[],
    actorId: string,
  ): Promise<SubjectResponse> {
    if (name === undefined && additionalGradeTypeIds === undefined) {
      throw new BadRequestException(
        'Укажите название или дополнительные типы работ',
      );
    }
    if (
      additionalGradeTypeIds !== undefined &&
      !roles.includes('director') &&
      !roles.includes('deputy')
    ) {
      throw new ForbiddenException(
        'Менять типы работ предмета могут только завуч и директор',
      );
    }

    const updated = await this.subjectsRepository.update(
      id,
      name,
      actorId,
      additionalGradeTypeIds,
    );
    if (updated === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (updated === 'invalid-grade-types') {
      throw new BadRequestException('Недопустимый дополнительный тип работы');
    }
    if (updated === undefined) {
      throw new NotFoundException('Предмет не найден');
    }

    return { id: updated.id, name: updated.name };
  }

  async delete(id: number, actorId: string): Promise<void> {
    const deleted = await this.subjectsRepository.delete(id, actorId);
    if (deleted === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (deleted === undefined) {
      throw new NotFoundException('Предмет не найден');
    }
  }
}
