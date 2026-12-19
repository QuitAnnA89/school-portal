import { Injectable, NotFoundException } from '@nestjs/common';
import type { CreateSubjectDto } from './dto/create-subject.dto.js';
import type { UpdateSubjectDto } from './dto/update-subject.dto.js';
import type { SubjectResponse } from './interfaces/subject-response.dto.js';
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

  async create(dto: CreateSubjectDto): Promise<SubjectResponse> {
    const created = await this.subjectsRepository.create({ name: dto.name });
    return { id: created.id, name: created.name };
  }

  async update(id: number, dto: UpdateSubjectDto): Promise<SubjectResponse> {
    const updated = await this.subjectsRepository.update(id, {
      name: dto.name,
    });
    if (updated === undefined) {
      throw new NotFoundException('Предмет не найден');
    }

    return { id: updated.id, name: updated.name };
  }

  async delete(id: number): Promise<void> {
    const deleted = await this.subjectsRepository.delete(id);
    if (deleted === undefined) {
      throw new NotFoundException('Предмет не найден');
    }
  }
}
