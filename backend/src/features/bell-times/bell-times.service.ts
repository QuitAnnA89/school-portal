import { AcademicYearsService } from '@/features/academic-years/index.js';
import { SchoolBreaksService } from '@/features/school-breaks/index.js';
import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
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
  BellBlockDto,
  CopyBellTimesDto,
  GetBellTimesQueryDto,
  SaveBellTimesDto,
  ShortenBellTimesDto,
} from './dto/index.js';
import type {
  BellScheduleResponse,
  BellTimesPreviewResponse,
} from './interfaces/index.js';
import { bellScheduleKey, shortenBellBlocks } from './utils/index.js';

type ScheduleRows = Awaited<ReturnType<BellTimesRepository['findSchedules']>>;

@Injectable()
export class BellTimesService {
  constructor(
    private readonly bellTimesRepository: BellTimesRepository,
    private readonly academicYearsService: AcademicYearsService,
    private readonly schoolBreaksService: SchoolBreaksService,
  ) {}

  async getBellTimes(
    { academicYearId, classId, date }: GetBellTimesQueryDto,
    roles: Role[],
  ): Promise<BellScheduleResponse[]> {
    if (!roles.includes('deputy')) {
      throw new ForbiddenException('Настраивать звонки может только завуч');
    }

    const year = await this.academicYearsService.getById(academicYearId);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (date !== undefined) {
      this.validateDate(date, year.start_year);
      if (!(await this.schoolBreaksService.isSchoolDay(academicYearId, date))) {
        return [];
      }
    }

    const rows = await this.bellTimesRepository.findSchedules(
      academicYearId,
      classId === undefined ? undefined : [classId],
      date,
    );
    return this.toResponse(rows);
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
      if (oneOff && weekdaysEnum.enumValues[date.getUTCDay() - 1] !== weekday) {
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
      this.validateBlocks(blocks);
      return {
        ...version,
        blocks: blocks.map(({ type, startTime, endTime }) => ({
          type,
          start_time: startTime,
          end_time: endTime,
        })),
      };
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
    this.validateDate(date, year.start_year);
    if (!(await this.schoolBreaksService.isSchoolDay(academicYearId, date))) {
      throw new BadRequestException('Выбранная дата не является учебным днём');
    }

    const rows = await this.bellTimesRepository.findSchedules(
      academicYearId,
      classIds,
      date,
    );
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
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять звонки закрытого учебного года',
      );
    }
    return year;
  }

  private validateDate(date: string, startYear: number) {
    const parsed = parseCalendarDate(date);
    if (parsed === undefined) {
      throw new BadRequestException('Указана несуществующая календарная дата');
    }
    if (date < `${startYear}-09-01` || date > `${startYear + 1}-08-31`) {
      throw new BadRequestException(
        'Дата должна входить в границы учебного года',
      );
    }
    return parsed;
  }

  private validateBlocks(blocks: BellBlockDto[]) {
    let lessons = 0;
    let extras = 0;
    let lunches = 0;
    let previousEnd: string | undefined;
    for (const { type, startTime, endTime } of blocks) {
      if (startTime >= endTime) {
        throw new BadRequestException(
          'Начало блока должно быть раньше окончания',
        );
      }
      if (previousEnd !== undefined && startTime < previousEnd) {
        throw new BadRequestException(
          'Блоки расписания не должны пересекаться',
        );
      }
      if (previousEnd !== undefined && startTime > previousEnd) {
        throw new BadRequestException(
          'Укажите перемену между блоками расписания',
        );
      }
      previousEnd = endTime;
      if (type === 'lesson') lessons++;
      if (type === 'extra') extras++;
      if (type === 'lunch') lunches++;
    }
    if (lessons + extras === 0) {
      throw new BadRequestException(
        'Добавьте хотя бы один урок или дополнительное занятие',
      );
    }
    if (lessons > 10) {
      throw new BadRequestException(
        'В расписании не может быть больше 10 уроков',
      );
    }
    if (lunches > 1) {
      throw new BadRequestException('В расписании может быть только один обед');
    }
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
