import { validateAcademicYearDate } from '@/features/academic-years/utils/index.js';
import { ClassesService } from '@/features/classes/index.js';
import type { ClassStudent } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassStudentsRepository } from './class-students.repository.js';
import type {
  CreateClassStudentDto,
  UpdateClassStudentDto,
} from './dto/index.js';
import type {
  ClassRosterEntryResponse,
  ClassStudentResponse,
} from './interfaces/index.js';
import { validateEnrollment } from './utils/index.js';

@Injectable()
export class ClassStudentsService {
  constructor(
    private readonly classStudentsRepository: ClassStudentsRepository,
    private readonly classesService: ClassesService,
  ) {}

  async getByClassId(
    classId: string,
    date: string,
  ): Promise<ClassRosterEntryResponse[]> {
    const year = await this.classesService.getYearForClass(classId);
    validateAcademicYearDate(date, year.start_year);

    const rows = await this.classStudentsRepository.findByClassIdAndDate(
      classId,
      date,
    );
    return rows.map(({ id, student, start_date, end_date }) => ({
      id,
      studentId: student.id,
      name: student.name,
      lastName: student.last_name,
      middleName: student.middle_name,
      startDate: start_date,
      endDate: end_date,
    }));
  }

  async create(
    classId: string,
    { studentId, startDate }: CreateClassStudentDto,
    actorId: string,
  ): Promise<ClassStudentResponse> {
    const created = await this.classStudentsRepository.create(
      {
        class_id: classId,
        student_id: studentId.toLowerCase(),
        start_date: startDate,
      },
      actorId.toLowerCase(),
      validateEnrollment,
    );
    if (created === 'class-not-found') {
      throw new NotFoundException('Класс не найден');
    }
    if (created === 'student-not-found') {
      throw new NotFoundException('Ученик не найден');
    }
    if (created === 'already-enrolled') {
      throw new ConflictException('Ученик уже зачислен в класс');
    }

    return this.toResponse(created);
  }

  async updateClass(
    classId: string,
    enrollmentId: string,
    { targetClassId, expectedYearStatus }: UpdateClassStudentDto,
    actorId: string,
  ): Promise<ClassStudentResponse> {
    const updated = await this.classStudentsRepository.updateClass(
      classId.toLowerCase(),
      enrollmentId,
      { targetClassId: targetClassId.toLowerCase(), expectedYearStatus },
      actorId.toLowerCase(),
    );
    if (updated === 'class-not-found') {
      throw new NotFoundException('Класс не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException('Учебный год закрыт');
    }
    if (updated === 'same-class') {
      throw new BadRequestException('Выберите другой класс');
    }
    if (updated === 'different-years') {
      throw new BadRequestException(
        'Классы должны относиться к одному учебному году',
      );
    }
    if (updated === 'enrollment-not-found') {
      throw new NotFoundException('Зачисление не найдено');
    }
    if (updated === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (updated === 'enrollment-changed') {
      throw new ConflictException(
        'Зачисление изменилось. Обновите состав класса',
      );
    }
    if (updated === 'student-not-found') {
      throw new NotFoundException('Ученик не найден');
    }

    return this.toResponse(updated);
  }

  private toResponse(
    row: Pick<
      ClassStudent,
      'id' | 'class_id' | 'student_id' | 'start_date' | 'end_date'
    >,
  ): ClassStudentResponse {
    return {
      id: row.id,
      classId: row.class_id,
      studentId: row.student_id,
      startDate: row.start_date,
      endDate: row.end_date,
    };
  }
}
