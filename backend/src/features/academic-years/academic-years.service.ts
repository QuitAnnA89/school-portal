import type { AcademicYear, Role } from '@/infrastructure/db/schema/index.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AcademicYearsRepository } from './academic-years.repository.js';
import type {
  AcademicYearResponse,
  AcademicYearsResponse,
  CurrentAcademicYearResponse,
} from './interfaces/index.js';
import { canViewAcademicYear } from './utils/index.js';

@Injectable()
export class AcademicYearsService {
  constructor(
    private readonly academicYearsRepository: AcademicYearsRepository,
  ) {}

  async getById(
    id: number,
  ): Promise<Pick<AcademicYear, 'id' | 'status' | 'start_year'>> {
    const year = await this.academicYearsRepository.findById(id);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    return year;
  }

  async getAccessibleYears(
    roles: Role[],
  ): Promise<AcademicYearsResponse | CurrentAcademicYearResponse> {
    if (!canViewAcademicYear('draft', roles)) {
      const current = await this.academicYearsRepository.findCurrentYear();
      if (current === undefined) {
        throw new NotFoundException('Текущий учебный год не создан');
      }
      return { current: this.toResponse(current) };
    }

    const years = await this.academicYearsRepository.findCurrentAndDraftYears();
    const current = years.find((year) => year.status === 'current');
    const draft = years.find((year) => year.status === 'draft');
    if (current === undefined || draft === undefined) {
      throw new NotFoundException('Текущий учебный год или черновик не создан');
    }
    if (draft.start_year !== current.start_year + 1) {
      throw new ConflictException(
        'Нет корректного черновика следующего учебного года',
      );
    }

    return { current: this.toResponse(current), draft: this.toResponse(draft) };
  }

  async getArchive(roles: Role[]): Promise<AcademicYearResponse[]> {
    if (!canViewAcademicYear('closed', roles)) {
      throw new ForbiddenException('Нет доступа к архиву учебных лет');
    }
    const years = await this.academicYearsRepository.findClosedYears();
    return years.map((year) => this.toResponse(year));
  }

  async startNextYear(currentYearId: number): Promise<AcademicYearsResponse> {
    const years =
      await this.academicYearsRepository.startNextYear(currentYearId);
    if (years === 'not-current') {
      throw new ConflictException('Указанный учебный год больше не текущий');
    }
    if (years === 'invalid-draft') {
      throw new ConflictException(
        'Нет корректного черновика следующего учебного года',
      );
    }
    if (years === 'year-limit-reached') {
      throw new ConflictException(
        'Достигнут предел поддерживаемых учебных лет',
      );
    }

    return {
      current: this.toResponse(years.current),
      draft: this.toResponse(years.draft),
    };
  }

  async updateMaxClassNumber(
    id: number,
    maxClassNumber: number,
    userRoles: Role[],
  ): Promise<AcademicYearResponse> {
    if (!userRoles.includes('director') && !userRoles.includes('deputy')) {
      throw new ForbiddenException(
        'Менять выпускной класс могут только завуч и директор',
      );
    }

    const updated = await this.academicYearsRepository.updateMaxClassNumber(
      id,
      maxClassNumber,
    );
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-not-draft') {
      throw new ConflictException(
        'Менять выпускной класс можно только в черновике учебного года',
      );
    }
    if (updated === 'class-above-limit') {
      throw new ConflictException(
        'В этом учебном году уже есть класс выше выбранного выпускного',
      );
    }

    return this.toResponse(updated);
  }

  private toResponse(
    year: Pick<AcademicYear, 'id' | 'start_year' | 'max_class_number'>,
  ): AcademicYearResponse {
    return {
      id: year.id,
      startYear: year.start_year,
      maxClassNumber: year.max_class_number,
    };
  }
}
