import type { AcademicYear } from '@/infrastructure/db/schema/index.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AcademicYearsRepository } from './academic-years.repository.js';
import type { AcademicYearsResponse } from './interfaces/academic-years-response.dto.js';

type YearRow = Pick<AcademicYear, 'id' | 'start_year'>;

const invalidDraftMessage =
  'Нет корректного черновика следующего учебного года';

@Injectable()
export class AcademicYearsService {
  constructor(
    private readonly academicYearsRepository: AcademicYearsRepository,
  ) {}

  async getById(
    id: number,
  ): Promise<Pick<AcademicYear, 'id' | 'status' | 'start_year'> | undefined> {
    return this.academicYearsRepository.findById(id);
  }

  async getCurrentAndDraftYears(): Promise<AcademicYearsResponse> {
    const years = await this.academicYearsRepository.findCurrentAndDraftYears();
    const current = years.find((year) => year.status === 'current');
    const draft = years.find((year) => year.status === 'draft');
    if (current === undefined || draft === undefined) {
      throw new NotFoundException('Текущий учебный год или черновик не создан');
    }
    if (draft.start_year !== current.start_year + 1) {
      throw new ConflictException(invalidDraftMessage);
    }

    return this.toResponse(current, draft);
  }

  async startNextYear(currentYearId: number): Promise<AcademicYearsResponse> {
    const years =
      await this.academicYearsRepository.startNextYear(currentYearId);
    if (years === 'not-current') {
      throw new ConflictException('Указанный учебный год больше не текущий');
    }
    if (years === 'invalid-draft') {
      throw new ConflictException(invalidDraftMessage);
    }

    return this.toResponse(years.current, years.draft);
  }

  private toResponse(current: YearRow, draft: YearRow): AcademicYearsResponse {
    return {
      current: { id: current.id, startYear: current.start_year },
      draft: { id: draft.id, startYear: draft.start_year },
    };
  }
}
