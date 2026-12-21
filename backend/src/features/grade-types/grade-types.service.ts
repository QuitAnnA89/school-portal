import { SubjectsService } from '@/features/subjects/index.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import { GradeTypesRepository } from './grade-types.repository.js';
import type { GradeTypeResponse } from './interfaces/index.js';

@Injectable()
export class GradeTypesService {
  constructor(
    private readonly gradeTypesRepository: GradeTypesRepository,
    private readonly subjectsService: SubjectsService,
  ) {}

  async getAll(
    subjectId: number | undefined,
    additionalOnly: boolean,
  ): Promise<GradeTypeResponse[]> {
    if (subjectId !== undefined) {
      const subject = await this.subjectsService.getById(subjectId);
      if (subject === undefined) {
        throw new NotFoundException('Предмет не найден');
      }
    }

    const rows = await this.gradeTypesRepository.findAll(
      subjectId,
      additionalOnly,
    );
    return rows.map(({ id, name, is_paired }) => ({
      id,
      name,
      isPaired: is_paired,
    }));
  }
}
