import { AcademicYearsService } from '@/features/academic-years/index.js';
import {
  canViewAcademicYear,
  getAcademicYearBounds,
} from '@/features/academic-years/utils/index.js';
import type { Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateSchoolBreakDto,
  UpdateSchoolBreakDto,
} from './dto/index.js';
import type { SchoolBreakResponse } from './interfaces/index.js';
import { SchoolBreaksRepository } from './school-breaks.repository.js';
import { getSchoolWeekday, parseCalendarDate } from './utils/index.js';

type SchoolBreakRow = Awaited<
  ReturnType<SchoolBreaksRepository['findSchoolBreaksByAcademicYearId']>
>[number];

function canManageCalendar(roles: Role[]): boolean {
  return roles.includes('deputy') || roles.includes('director');
}

@Injectable()
export class SchoolBreaksService {
  constructor(
    private readonly schoolBreaksRepository: SchoolBreaksRepository,
    private readonly academicYearsService: AcademicYearsService,
  ) {}

  async getSchoolBreaksByAcademicYear(
    academicYearId: number,
    roles: Role[],
  ): Promise<SchoolBreakResponse[]> {
    const year = await this.academicYearsService.getById(academicYearId);
    if (!canViewAcademicYear(year.status, roles)) {
      throw new ForbiddenException(
        'Нет доступа к календарю этого учебного года',
      );
    }

    const rows =
      await this.schoolBreaksRepository.findSchoolBreaksByAcademicYearId(
        academicYearId,
      );
    return rows.map((row) => this.toResponse(row));
  }

  async createSchoolBreak(
    { academicYearId, type, name, startDate, endDate }: CreateSchoolBreakDto,
    roles: Role[],
    actorId: string,
  ): Promise<SchoolBreakResponse> {
    if (!canManageCalendar(roles)) {
      throw new ForbiddenException(
        'Изменять календарь могут только завуч и директор',
      );
    }

    const year = await this.academicYearsService.getById(academicYearId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }

    this.validateDates(year.start_year, startDate, endDate);

    const created = await this.schoolBreaksRepository.createSchoolBreak(
      {
        academic_year_id: academicYearId,
        type,
        name,
        start_date: startDate,
        end_date: endDate,
      },
      actorId,
    );
    if (created === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (created === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (created === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }
    if (created === 'overlap') {
      throw new ConflictException(
        'Период пересекается с каникулами или праздником',
      );
    }

    return this.toResponse(created);
  }

  async updateSchoolBreak(
    id: number,
    { type, name, startDate, endDate }: UpdateSchoolBreakDto,
    roles: Role[],
    actorId: string,
  ): Promise<SchoolBreakResponse> {
    if (!canManageCalendar(roles)) {
      throw new ForbiddenException(
        'Изменять календарь могут только завуч и директор',
      );
    }
    if (
      type === undefined &&
      name === undefined &&
      startDate === undefined &&
      endDate === undefined
    ) {
      throw new BadRequestException('Укажите название, тип или даты');
    }
    if ((startDate === undefined) !== (endDate === undefined)) {
      throw new BadRequestException('Укажите обе даты');
    }

    const year = await this.schoolBreaksRepository.findYearByBreakId(id);
    if (year === undefined) {
      throw new NotFoundException('Период не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }

    if (startDate !== undefined && endDate !== undefined) {
      this.validateDates(year.start_year, startDate, endDate);
    }

    const updated = await this.schoolBreaksRepository.updateSchoolBreak(
      id,
      year.id,
      {
        type,
        name,
        start_date: startDate,
        end_date: endDate,
      },
      actorId,
    );
    if (updated === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (updated === undefined) {
      throw new NotFoundException('Период не найден');
    }
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }
    if (updated === 'overlap') {
      throw new ConflictException(
        'Период пересекается с каникулами или праздником',
      );
    }

    return this.toResponse(updated);
  }

  async deleteSchoolBreak(
    id: number,
    roles: Role[],
    actorId: string,
  ): Promise<void> {
    if (!canManageCalendar(roles)) {
      throw new ForbiddenException(
        'Изменять календарь могут только завуч и директор',
      );
    }

    const year = await this.schoolBreaksRepository.findYearByBreakId(id);
    if (year === undefined) {
      throw new NotFoundException('Период не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }

    const deleted = await this.schoolBreaksRepository.deleteSchoolBreak(
      id,
      year.id,
      actorId,
    );
    if (deleted === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (deleted === undefined) {
      throw new NotFoundException('Период не найден');
    }
    if (deleted === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (deleted === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять календарь закрытого учебного года',
      );
    }
  }

  async isSchoolDay(academicYearId: number, date: string): Promise<boolean> {
    const calendarDate = parseCalendarDate(date);
    if (calendarDate === undefined) {
      throw new BadRequestException('Указана несуществующая календарная дата');
    }

    if (getSchoolWeekday(calendarDate) === undefined) {
      return false;
    }

    const term = await this.schoolBreaksRepository.findTermWithoutBreak(
      academicYearId,
      date,
    );
    return term !== undefined;
  }

  private validateDates(
    startYear: number,
    startDate: string,
    endDate: string,
  ): void {
    if (
      parseCalendarDate(startDate) === undefined ||
      parseCalendarDate(endDate) === undefined
    ) {
      throw new BadRequestException('Указана несуществующая календарная дата');
    }

    const { minDate, maxDate } = getAcademicYearBounds(startYear);
    if (
      startDate < minDate ||
      startDate > maxDate ||
      endDate < minDate ||
      endDate > maxDate
    ) {
      throw new BadRequestException(
        'Даты должны входить в границы учебного года',
      );
    }
    if (endDate < startDate) {
      throw new BadRequestException(
        'Дата окончания не может быть раньше даты начала',
      );
    }
  }

  private toResponse(row: SchoolBreakRow): SchoolBreakResponse {
    return {
      id: row.id,
      academicYearId: row.academic_year_id,
      type: row.type,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
    };
  }
}
