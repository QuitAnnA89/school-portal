import { AcademicYearsService } from '@/features/academic-years/index.js';
import { getAcademicYearBounds } from '@/features/academic-years/utils/index.js';
import {
  getSchoolWeekday,
  parseCalendarDate,
} from '@/features/school-breaks/utils/index.js';
import { weekdaysEnum, type Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BellTimesRepository } from './bell-times.repository.js';
import type {
  CopyBellTimesDto,
  GetBellTimesQueryDto,
  SaveBellTimesDto,
  ShortenBellTimesDto,
} from './dto/index.js';
import type {
  BellScheduleResponse,
  BellTimesPreviewResponse,
} from './interfaces/index.js';
import {
  bellScheduleKey,
  shortenBellBlocks,
  validateBellBlocks,
} from './utils/index.js';

type ScheduleRows = Awaited<ReturnType<BellTimesRepository['findSchedules']>>;

@Injectable()
export class BellTimesService {
  constructor(
    private readonly bellTimesRepository: BellTimesRepository,
    private readonly academicYearsService: AcademicYearsService,
  ) {}

  async getBellTimes(
    { academicYearId, classId, date }: GetBellTimesQueryDto,
    roles: Role[],
  ): Promise<BellScheduleResponse[]> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const year = await this.academicYearsService.getById(academicYearId);
    const classIds = classId === undefined ? undefined : [classId];
    const rows =
      date === undefined
        ? await this.bellTimesRepository.findSchedules(academicYearId, classIds)
        : await this.getScheduleRowsForDate(
            academicYearId,
            date,
            year.start_year,
            classIds,
          );
    return this.toResponse(rows ?? []);
  }

  async saveBellTimes(
    { academicYearId, days }: SaveBellTimesDto,
    roles: Role[],
  ): Promise<BellScheduleResponse[]> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const year = await this.getWritableYear(academicYearId);
    const keys = new Set<string>();
    const schedules = days.map((day) => {
      const { weekday, effectiveFrom, oneOff = false, blocks } = day;
      const date = this.validateDate(effectiveFrom, year.start_year);
      if (oneOff && getSchoolWeekday(date) !== weekday) {
        throw new BadRequestException(
          'День недели не совпадает с датой разового расписания',
        );
      }
      const version = {
        class_id: day.classId,
        weekday,
        effective_from: effectiveFrom,
        one_off: oneOff,
      };
      const key = bellScheduleKey(version);
      if (keys.has(key)) {
        throw new BadRequestException('Версия расписания звонков повторяется');
      }
      keys.add(key);
      validateBellBlocks(blocks);
      return { ...version, blocks };
    });

    const saved = await this.bellTimesRepository.saveSchedules(
      academicYearId,
      schedules,
    );
    if (saved === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (saved === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять звонки закрытого учебного года',
      );
    }
    if (saved === 'class-not-found') {
      throw new NotFoundException('Класс не найден');
    }
    return this.toResponse(saved);
  }

  async previewBellTimesCopy(
    {
      sourceId,
      academicYearId,
      classIds,
      weekdays,
      effectiveFrom,
    }: CopyBellTimesDto,
    roles: Role[],
  ): Promise<BellTimesPreviewResponse> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const year = await this.getWritableYear(academicYearId);
    this.validateDate(effectiveFrom, year.start_year);
    const rows = await this.bellTimesRepository.findScheduleById(sourceId);
    const [source] = this.toResponse(rows);
    if (source === undefined) {
      throw new NotFoundException('Расписание звонков не найдено');
    }
    if (source.oneOff) {
      throw new BadRequestException(
        'Для копирования выберите недельную сетку звонков',
      );
    }
    const targets = await this.bellTimesRepository.findTargetClasses(
      academicYearId,
      classIds,
    );
    if (targets.length !== classIds.length) {
      throw new NotFoundException('Класс не найден');
    }

    const selectedDays = weekdaysEnum.enumValues.filter((day) =>
      weekdays.includes(day),
    );
    const days = targets.flatMap(({ id }) =>
      selectedDays.map((weekday) => ({
        classId: id,
        weekday,
        effectiveFrom,
        oneOff: false,
        blocks: source.blocks.map(({ type, startTime, endTime }) => ({
          type,
          startTime,
          endTime,
        })),
      })),
    );
    return { academicYearId, days };
  }

  async previewShortDay(
    {
      academicYearId,
      date,
      classIds,
      lessonMinutes,
      keepLunchTime,
    }: ShortenBellTimesDto,
    roles: Role[],
  ): Promise<BellTimesPreviewResponse> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const year = await this.getWritableYear(academicYearId);
    const rows = await this.getScheduleRowsForDate(
      academicYearId,
      date,
      year.start_year,
      classIds,
    );
    if (rows === undefined) {
      throw new BadRequestException('Выбранная дата не является учебным днём');
    }
    const schedules = this.toResponse(rows);
    if (schedules.length !== classIds.length) {
      throw new NotFoundException(
        'Для выбранных классов не найдены звонки на эту дату',
      );
    }
    const days = schedules.map(({ classId, weekday, blocks }) => {
      const shortened = shortenBellBlocks(blocks, lessonMinutes, keepLunchTime);
      if (shortened.length > 100) {
        throw new BadRequestException(
          'После добавления перемены в расписании больше 100 блоков',
        );
      }
      return {
        classId,
        weekday,
        effectiveFrom: date,
        oneOff: true,
        blocks: shortened,
      };
    });
    return { academicYearId, days };
  }

  async deleteBellSchedule(id: number, roles: Role[]): Promise<void> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const deleted = await this.bellTimesRepository.deleteBellSchedule(id);
    if (deleted === 'not-found') {
      throw new NotFoundException('Расписание звонков не найдено');
    }
    if (deleted === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять звонки закрытого учебного года',
      );
    }
  }

  private async getWritableYear(academicYearId: number) {
    const year = await this.academicYearsService.getById(academicYearId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять звонки закрытого учебного года',
      );
    }
    return year;
  }

  private async getScheduleRowsForDate(
    academicYearId: number,
    date: string,
    startYear: number,
    classIds?: string[],
  ) {
    const weekday = getSchoolWeekday(this.validateDate(date, startYear));
    if (weekday === undefined) {
      return undefined;
    }

    return this.bellTimesRepository.findSchedulesForDate(
      academicYearId,
      date,
      weekday,
      classIds,
    );
  }

  private validateDate(date: string, startYear: number) {
    const parsed = parseCalendarDate(date);
    if (parsed === undefined) {
      throw new BadRequestException('Указана несуществующая календарная дата');
    }
    const { minDate, maxDate } = getAcademicYearBounds(startYear);
    if (date < minDate || date > maxDate) {
      throw new BadRequestException(
        'Дата должна входить в границы учебного года',
      );
    }
    return parsed;
  }

  private toResponse(rows: ScheduleRows): BellScheduleResponse[] {
    const schedules: BellScheduleResponse[] = [];
    let lessonNumber = 0;
    for (const row of rows) {
      let schedule = schedules.at(-1);
      if (schedule?.id !== row.id) {
        schedule = {
          id: row.id,
          classId: row.class_id,
          weekday: row.weekday,
          effectiveFrom: row.effective_from,
          oneOff: row.one_off,
          blocks: [],
        };
        schedules.push(schedule);
        lessonNumber = 0;
      }
      schedule.blocks.push({
        type: row.type,
        startTime: row.start_time.slice(0, 5),
        endTime: row.end_time.slice(0, 5),
        lessonNumber: row.type === 'lesson' ? ++lessonNumber : null,
      });
    }
    return schedules;
  }
}
