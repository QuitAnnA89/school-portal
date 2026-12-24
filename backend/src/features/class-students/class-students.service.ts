import { validateAcademicYearDate } from '@/features/academic-years/utils/index.js';
import { ClassesService } from '@/features/classes/index.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassStudentsRepository } from './class-students.repository.js';
import type { CreateClassStudentDto } from './dto/index.js';
import type {
  ClassRosterEntryResponse,
  ClassStudentResponse,
} from './interfaces/index.js';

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
    const year = await this.classesService.getYearForClass(classId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя зачислять учеников в закрытом учебном году',
      );
    }
    const { maxDate } = validateAcademicYearDate(startDate, year.start_year);

    const created = await this.classStudentsRepository.create(
      {
        class_id: classId,
        student_id: studentId.toLowerCase(),
        start_date: startDate,
      },
      year.id,
      maxDate,
      actorId.toLowerCase(),
    );
    if (created === 'class-not-found') {
      throw new NotFoundException('Класс не найден');
    }
    if (created === 'year-closed') {
      throw new ConflictException(
        'Нельзя зачислять учеников в закрытом учебном году',
      );
    }
    if (created === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (created === 'student-not-found') {
      throw new NotFoundException('Ученик не найден');
    }
    if (created === 'already-enrolled') {
      throw new ConflictException('Ученик уже зачислен в класс');
    }

    return {
      id: created.id,
      classId: created.class_id,
      studentId: created.student_id,
      startDate: created.start_date,
      endDate: created.end_date,
    };
  }
}
