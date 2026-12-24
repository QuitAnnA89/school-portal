import { hashToken } from '@/common/security/index.js';
import { validateAcademicYearDate } from '@/features/academic-years/utils/index.js';
import type { ClassStudentResponse } from '@/features/class-students/interfaces/index.js';
import { ClassesService } from '@/features/classes/index.js';
import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateWithdrawalDto,
  PreviewWithdrawalDto,
  ReadmitStudentDto,
} from './dto/index.js';
import type {
  WithdrawalListEntryResponse,
  WithdrawalPreviewResponse,
  WithdrawalResponse,
} from './interfaces/index.js';
import { StudentWithdrawalsRepository } from './student-withdrawals.repository.js';

type PreviewResult = Awaited<
  ReturnType<StudentWithdrawalsRepository['findPreview']>
>;
type ResolutionResult = Awaited<
  ReturnType<StudentWithdrawalsRepository['resolve']>
>;

@Injectable()
export class StudentWithdrawalsService {
  constructor(
    private readonly withdrawalsRepository: StudentWithdrawalsRepository,
    private readonly classesService: ClassesService,
  ) {}

  async preview({
    studentId,
    withdrawalDate,
  }: PreviewWithdrawalDto): Promise<WithdrawalPreviewResponse> {
    this.validateCalendarDate(withdrawalDate);
    const snapshot = await this.withdrawalsRepository.findPreview(studentId);
    if (typeof snapshot === 'string') {
      this.throwPreviewError(snapshot);
    }
    return this.buildPreview(snapshot, withdrawalDate);
  }

  async create(
    dto: CreateWithdrawalDto,
    actorId: string,
  ): Promise<WithdrawalResponse> {
    this.validateCalendarDate(dto.withdrawalDate);
    const result = await this.withdrawalsRepository.create(
      dto.studentId,
      dto.withdrawalDate,
      actorId.toLowerCase(),
      (snapshot) => {
        const endDate = this.getEndDate(snapshot, dto.withdrawalDate);
        if (
          this.getPreviewToken(snapshot, dto.withdrawalDate) !==
          dto.previewToken
        ) {
          throw new ConflictException('Предварительный просмотр устарел');
        }
        return endDate;
      },
    );
    if (result === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (result === 'stale-preview') {
      throw new ConflictException('Предварительный просмотр устарел');
    }
    if (typeof result === 'string') {
      this.throwPreviewError(result);
    }
    return {
      id: result.id,
      studentId: result.period.studentId,
      enrollmentId: result.period.id,
      classId: result.period.classId,
      startDate: result.period.startDate,
      withdrawalDate: dto.withdrawalDate,
      endDate: result.endDate,
    };
  }

  async getByClass(classId: string): Promise<WithdrawalListEntryResponse[]> {
    await this.classesService.getYearForClass(classId);
    return this.withdrawalsRepository.findByClass(classId);
  }

  async cancel(id: string, actorId: string): Promise<ClassStudentResponse> {
    const result = await this.withdrawalsRepository.resolve(
      id,
      actorId.toLowerCase(),
    );
    return this.getResolvedPeriod(result);
  }

  async readmit(
    id: string,
    dto: ReadmitStudentDto,
    actorId: string,
  ): Promise<ClassStudentResponse> {
    this.validateCalendarDate(dto.startDate);
    const result = await this.withdrawalsRepository.resolve(
      id,
      actorId.toLowerCase(),
      {
        classId: dto.classId,
        startDate: dto.startDate,
        validateDate: (year, withdrawalDate) => {
          validateAcademicYearDate(dto.startDate, year.start_year);
          if (dto.startDate <= withdrawalDate) {
            throw new BadRequestException(
              'Дата повторного приёма должна быть позже даты выбытия',
            );
          }
        },
      },
    );
    return this.getResolvedPeriod(result);
  }

  private validateCalendarDate(value: string) {
    if (parseCalendarDate(value) === undefined) {
      throw new BadRequestException('Указана несуществующая календарная дата');
    }
  }

  private getEndDate(
    snapshot: Exclude<PreviewResult, string>,
    withdrawalDate: string,
  ) {
    const { parsed } = validateAcademicYearDate(
      withdrawalDate,
      snapshot.year.start_year,
    );
    if (withdrawalDate <= snapshot.period.startDate) {
      throw new BadRequestException(
        'Дата выбытия должна быть позже даты начала обучения',
      );
    }
    parsed.setUTCDate(parsed.getUTCDate() - 1);
    return parsed.toISOString().slice(0, 10);
  }

  private getPreviewToken(
    snapshot: Exclude<PreviewResult, string>,
    withdrawalDate: string,
  ) {
    return hashToken(JSON.stringify({ withdrawalDate, snapshot }));
  }

  private buildPreview(
    snapshot: Exclude<PreviewResult, string>,
    withdrawalDate: string,
  ): WithdrawalPreviewResponse {
    const { student, period, parents } = snapshot;
    return {
      student: {
        id: student.id,
        name: student.name,
        lastName: student.last_name,
        middleName: student.middle_name,
      },
      enrollmentId: period.id,
      classId: period.classId,
      classNumber: period.classNumber,
      startDate: period.startDate,
      withdrawalDate,
      endDate: this.getEndDate(snapshot, withdrawalDate),
      parents: parents.map(({ id, name, last_name, middle_name }) => ({
        id,
        name,
        lastName: last_name,
        middleName: middle_name,
      })),
      previewToken: this.getPreviewToken(snapshot, withdrawalDate),
    };
  }

  private throwPreviewError(error: Extract<PreviewResult, string>): never {
    if (error === 'student-not-found') {
      throw new NotFoundException('Ученик не найден');
    }
    if (error === 'already-withdrawn') {
      throw new ConflictException('Выбытие ученика уже оформлено');
    }
    throw new ConflictException(
      'У ученика нет открытого периода обучения в текущем учебном году',
    );
  }

  private getResolvedPeriod(result: ResolutionResult): ClassStudentResponse {
    switch (result) {
      case 'forbidden':
        throw new ForbiddenException('Forbidden resource');
      case 'withdrawal-not-found':
        throw new NotFoundException('Выбытие не найдено');
      case 'class-not-found':
        throw new NotFoundException('Класс не найден');
      case 'student-not-found':
        throw new NotFoundException('Ученик не найден');
      case 'already-resolved':
        throw new ConflictException(
          'Это выбытие уже отменили или ученика приняли снова',
        );
      case 'not-current':
        throw new ConflictException(
          'Операция доступна только в текущем учебном году',
        );
      case 'period-changed':
        throw new ConflictException('Исходный период обучения изменился');
      case 'enrollment-conflict':
        throw new ConflictException('Ученик уже зачислен в класс');
      default:
        return result;
    }
  }
}
