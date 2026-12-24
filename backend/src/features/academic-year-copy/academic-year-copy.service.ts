import { getAcademicYearBounds } from '@/features/academic-years/utils/index.js';
import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
import type { Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AcademicYearCopyRepository } from './academic-year-copy.repository.js';
import type {
  CopyAcademicYearDto,
  PreviewAcademicYearCopyDto,
} from './dto/index.js';
import type {
  AcademicYearCopyResponse,
  CopyPlan,
  CopySnapshot,
} from './interfaces/index.js';
import {
  getPreviewToken,
  planBellTimes,
  planCalendar,
  planSubjects,
} from './utils/index.js';

@Injectable()
export class AcademicYearCopyService {
  constructor(private readonly repository: AcademicYearCopyRepository) {}

  async preview(
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
    roles: Role[],
  ): Promise<AcademicYearCopyResponse> {
    this.checkSelection(targetId, dto, roles);
    const snapshot = await this.repository.findSnapshot(targetId, dto);
    const changes = this.plan(targetId, dto, snapshot);
    return {
      sourceYearId: dto.sourceYearId,
      targetYearId: targetId,
      mode: dto.mode ?? 'merge',
      previewToken: getPreviewToken(targetId, dto, snapshot),
      changes,
    };
  }

  async copy(
    targetId: number,
    dto: CopyAcademicYearDto,
    roles: Role[],
    actorId: string,
  ): Promise<AcademicYearCopyResponse> {
    this.checkSelection(targetId, dto, roles);
    const changes = await this.repository.apply(
      targetId,
      dto,
      actorId,
      (snapshot) => {
        if (dto.previewToken !== getPreviewToken(targetId, dto, snapshot)) {
          throw new ConflictException(
            'Данные изменились. Повторите предварительный просмотр',
          );
        }
        const plan = this.plan(targetId, dto, snapshot);
        if (plan.conflicts.length > 0) {
          throw new ConflictException('Устраните конфликты перед копированием');
        }
        return plan;
      },
    );
    if (changes === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    return {
      sourceYearId: dto.sourceYearId,
      targetYearId: targetId,
      mode: dto.mode ?? 'merge',
      previewToken: dto.previewToken,
      changes,
    };
  }

  private checkSelection(
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
    roles: Role[],
  ) {
    if (!roles.includes('deputy') && !roles.includes('director')) {
      throw new ForbiddenException(
        'Копировать настройки могут только завуч и директор',
      );
    }
    if (dto.bellTimes && !roles.includes('deputy')) {
      throw new ForbiddenException('Копировать звонки может только завуч');
    }
    if (dto.sourceYearId === targetId) {
      throw new BadRequestException('Выберите разные учебные годы');
    }
    const byClass =
      dto.classes || dto.subjects || dto.teachers || dto.bellTimes;
    if (!byClass && !dto.terms && !dto.schoolBreaks) {
      throw new BadRequestException('Выберите настройки для копирования');
    }
    if (byClass && !dto.classNumbers?.length) {
      throw new BadRequestException('Укажите номера классов для копирования');
    }
    if (!byClass && dto.classNumbers) {
      throw new BadRequestException(
        'Для копирования календаря не нужны номера классов',
      );
    }
    if (
      dto.bellTimesDate !== undefined &&
      (!dto.bellTimes || !parseCalendarDate(dto.bellTimesDate))
    ) {
      throw new BadRequestException('Проверьте выбор звонков и дату шаблона');
    }
    if (
      (dto.termDates && !dto.terms) ||
      (dto.schoolBreakDates && !dto.schoolBreaks)
    ) {
      throw new BadRequestException(
        'Для изменения дат выберите соответствующий раздел календаря',
      );
    }
  }

  private plan(
    targetId: number,
    dto: PreviewAcademicYearCopyDto,
    snapshot: CopySnapshot,
  ) {
    const source = snapshot.years.find((year) => year.id === dto.sourceYearId);
    const target = snapshot.years.find((year) => year.id === targetId);
    if (!source || !target) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (target.status !== 'draft') {
      throw new ConflictException(
        'Копировать настройки можно только в черновик',
      );
    }
    if (source.status === 'draft') {
      throw new ConflictException(
        'Источником может быть текущий или закрытый учебный год',
      );
    }
    const { minDate, maxDate } = getAcademicYearBounds(source.startYear);
    if (
      dto.bellTimesDate &&
      (dto.bellTimesDate < minDate || dto.bellTimesDate > maxDate)
    ) {
      throw new BadRequestException(
        'Дата шаблона звонков должна входить в исходный учебный год',
      );
    }

    const plan: CopyPlan = {
      classes: [],
      subjects: [],
      terms: [],
      schoolBreaks: { add: [], remove: [] },
      bellTimes: [],
      warnings: [],
      conflicts: [],
    };
    for (const number of (dto.classNumbers ?? []).toSorted((a, b) => a - b)) {
      if (number > target.maxClassNumber) {
        throw new ConflictException(
          'Номер класса превышает выпускной класс черновика',
        );
      }
      if (
        !snapshot.classes.some(
          (row) => row.yearId === source.id && row.classNumber === number,
        )
      ) {
        throw new BadRequestException('В исходном году нет выбранного класса');
      }
      if (
        !snapshot.classes.some(
          (row) => row.yearId === target.id && row.classNumber === number,
        )
      ) {
        if (!dto.classes) {
          throw new ConflictException(
            'Создайте недостающие классы или включите их копирование',
          );
        }
        plan.classes.push(number);
      }
    }

    if (dto.subjects || dto.teachers) planSubjects(plan, snapshot, dto);
    if (dto.bellTimes) planBellTimes(plan, snapshot, dto, target.startYear);
    if (dto.terms || dto.schoolBreaks)
      planCalendar(plan, snapshot, dto, source.startYear, target.startYear);
    return plan;
  }
}
