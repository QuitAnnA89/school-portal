import { AcademicYearsService } from '@/features/academic-years/index.js';
import {
  canViewAcademicYear,
  getAcademicYearBounds,
} from '@/features/academic-years/utils/index.js';
import type { Role, Term } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isISO8601 } from 'class-validator';
import type { SaveTermsDto } from './dto/index.js';
import type { TermResponse } from './interfaces/index.js';
import { TermsRepository } from './terms.repository.js';
import { toTermRow } from './utils/index.js';

type TermRow = Pick<
  Term,
  'id' | 'academic_year_id' | 'number' | 'start_date' | 'end_date'
>;

@Injectable()
export class TermsService {
  constructor(
    private readonly termsRepository: TermsRepository,
    private readonly academicYearsService: AcademicYearsService,
  ) {}

  async getByAcademicYear(
    academicYearId: number,
    userRoles: Role[],
  ): Promise<TermResponse[]> {
    const year = await this.academicYearsService.getById(academicYearId);
    if (!canViewAcademicYear(year.status, userRoles)) {
      throw new ForbiddenException(
        'Нет доступа к триместрам этого учебного года',
      );
    }

    const rows =
      await this.termsRepository.findByAcademicYearId(academicYearId);
    return rows.map((row) => this.toResponse(row));
  }

  async save(dto: SaveTermsDto, actorId: string): Promise<TermResponse[]> {
    const year = await this.academicYearsService.getById(dto.academicYearId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять триместры в закрытом учебном году',
      );
    }

    const sortedTerms = [...dto.terms].sort((a, b) => a.number - b.number);
    if (
      sortedTerms.length !== 3 ||
      sortedTerms.some((term, index) => term.number !== index + 1)
    ) {
      throw new BadRequestException(
        'Необходимо передать триместры с номерами 1, 2 и 3 по одному разу',
      );
    }

    const { minDate, maxDate } = getAcademicYearBounds(year.start_year);

    for (const term of sortedTerms) {
      if (
        !isISO8601(term.startDate, { strict: true }) ||
        !isISO8601(term.endDate, { strict: true })
      ) {
        throw new BadRequestException(
          'Указана несуществующая календарная дата',
        );
      }

      if (
        term.startDate < minDate ||
        term.startDate > maxDate ||
        term.endDate < minDate ||
        term.endDate > maxDate
      ) {
        throw new BadRequestException(
          'Даты триместров должны входить в границы учебного года',
        );
      }

      if (term.startDate >= term.endDate) {
        throw new BadRequestException(
          'Начало триместра должно быть раньше его конца',
        );
      }
    }

    for (let i = 1; i < sortedTerms.length; i += 1) {
      if (sortedTerms[i - 1].endDate >= sortedTerms[i].startDate) {
        throw new BadRequestException(
          'Следующий триместр должен начинаться после окончания предыдущего',
        );
      }
    }

    const saved = await this.termsRepository.save(
      dto.academicYearId,
      sortedTerms.map(toTermRow),
      actorId,
    );
    if (saved === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (saved === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (saved === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять триместры в закрытом учебном году',
      );
    }

    return saved.map((row) => this.toResponse(row));
  }

  private toResponse(row: TermRow): TermResponse {
    return {
      id: row.id,
      academicYearId: row.academic_year_id,
      number: row.number,
      startDate: row.start_date,
      endDate: row.end_date,
    };
  }
}
