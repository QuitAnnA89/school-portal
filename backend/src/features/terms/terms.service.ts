import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import type { Role, Term } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isISO8601 } from 'class-validator';
import type { SaveTermsDto } from './dto/save-terms.dto.js';
import type { TermResponse } from './interfaces/term-response.dto.js';
import { TermsRepository } from './terms.repository.js';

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
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }

    const canViewAnyYear = userRoles.some(
      (role) => role === 'admin' || role === 'director' || role === 'deputy',
    );
    if (!canViewAnyYear && year.status !== 'current') {
      throw new ForbiddenException(
        'Нет доступа к триместрам этого учебного года',
      );
    }

    const rows =
      await this.termsRepository.findByAcademicYearId(academicYearId);
    return rows.map((row) => this.toResponse(row));
  }

  async save(dto: SaveTermsDto): Promise<TermResponse[]> {
    const closedMessage = 'Нельзя изменять триместры в закрытом учебном году';
    const year = await this.academicYearsService.getById(dto.academicYearId);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(closedMessage);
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

    const minDate = `${year.start_year}-09-01`;
    const maxDate = `${year.start_year + 1}-08-31`;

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

    const rows = sortedTerms.map((term) => ({
      number: term.number,
      start_date: term.startDate,
      end_date: term.endDate,
    }));

    const saved = await this.termsRepository.save(dto.academicYearId, rows);
    if (saved === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (saved === 'year-closed') {
      throw new ConflictException(closedMessage);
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
