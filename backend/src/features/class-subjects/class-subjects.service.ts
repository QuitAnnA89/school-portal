import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import { ClassesService } from '@/features/classes/classes.service.js';
import { SubjectsService } from '@/features/subjects/subjects.service.js';
import { UsersService } from '@/features/users/users.service.js';
import type { Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassSubjectsRepository } from './class-subjects.repository.js';
import type { CreateClassSubjectDto } from './dto/create-class-subject.dto.js';
import type { UpdateClassSubjectDto } from './dto/update-class-subject.dto.js';
import type { ClassSubjectResponse } from './interfaces/class-subject-response.dto.js';
import type { ClassSubjectTeacherResponse } from './interfaces/class-subject-teacher-response.dto.js';

@Injectable()
export class ClassSubjectsService {
  constructor(
    private readonly classSubjectsRepository: ClassSubjectsRepository,
    private readonly classesService: ClassesService,
    private readonly academicYearsService: AcademicYearsService,
    private readonly subjectsService: SubjectsService,
    private readonly usersService: UsersService,
  ) {}

  async getByClassId(
    classId: string,
    userRoles: Role[],
  ): Promise<ClassSubjectResponse[]> {
    const schoolClass = await this.classesService.getById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    const year = await this.academicYearsService.getById(
      schoolClass.academicYearId,
    );
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }

    const canViewAnyYear = userRoles.some(
      (role) => role === 'admin' || role === 'director' || role === 'deputy',
    );
    if (!canViewAnyYear && year.status !== 'current') {
      throw new ForbiddenException(
        'Нет доступа к предметам классов этого учебного года',
      );
    }

    const rows = await this.classSubjectsRepository.findByClassId(classId);
    return rows.map((row) => this.toResponse(row));
  }

  async create(
    classId: string,
    dto: CreateClassSubjectDto,
  ): Promise<ClassSubjectResponse> {
    const schoolClass = await this.classesService.getById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    const year = await this.academicYearsService.getById(
      schoolClass.academicYearId,
    );
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }

    const subject = await this.subjectsService.getById(dto.subjectId);
    if (subject === undefined) {
      throw new BadRequestException('Предмет не найден');
    }

    const teacher =
      dto.teacherId == null ? null : await this.getActiveTeacher(dto.teacherId);

    const created = await this.classSubjectsRepository.create(
      schoolClass.academicYearId,
      {
        class_id: classId,
        subject_id: subject.id,
        teacher_id: teacher?.id ?? null,
        lessons_per_week: dto.lessonsPerWeek,
      },
    );
    if (created === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (created === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (created === 'already-exists') {
      throw new ConflictException('Такой предмет уже есть в этом классе');
    }

    return this.toResponse(created);
  }

  async update(
    classId: string,
    id: number,
    dto: UpdateClassSubjectDto,
  ): Promise<ClassSubjectResponse> {
    if (dto.lessonsPerWeek === undefined && dto.teacherId === undefined) {
      throw new BadRequestException(
        'Нужно передать lessonsPerWeek или teacherId',
      );
    }

    const schoolClass = await this.classesService.getById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    const year = await this.academicYearsService.getById(
      schoolClass.academicYearId,
    );
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }

    const active = await this.classSubjectsRepository.findActiveById(
      classId,
      id,
    );
    if (active === undefined) {
      throw new NotFoundException('Предмет класса не найден');
    }

    const data: { lessons_per_week?: number; teacher_id?: string | null } = {};
    if (dto.lessonsPerWeek !== undefined) {
      data.lessons_per_week = dto.lessonsPerWeek;
    }
    if (typeof dto.teacherId === 'string') {
      const teacher = await this.getActiveTeacher(dto.teacherId);
      data.teacher_id = teacher.id;
    } else if (dto.teacherId === null) {
      data.teacher_id = null;
    }

    const updated = await this.classSubjectsRepository.update(
      schoolClass.academicYearId,
      classId,
      id,
      data,
    );
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (updated === undefined) {
      throw new NotFoundException('Предмет класса не найден');
    }

    return this.toResponse(updated);
  }

  async delete(classId: string, id: number): Promise<void> {
    const schoolClass = await this.classesService.getById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    const year = await this.academicYearsService.getById(
      schoolClass.academicYearId,
    );
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }

    const deleted = await this.classSubjectsRepository.delete(
      schoolClass.academicYearId,
      classId,
      id,
    );
    if (deleted === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (deleted === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (deleted === undefined) {
      throw new NotFoundException('Предмет класса не найден');
    }
  }

  private toResponse(row: {
    id: number;
    class_id: string;
    lessons_per_week: number;
    subject: { id: number; name: string };
    teacher: {
      id: string;
      last_name: string;
      name: string;
      middle_name: string | null;
    } | null;
  }): ClassSubjectResponse {
    const teacher = row.teacher;
    return {
      id: row.id,
      classId: row.class_id,
      subject: { id: row.subject.id, name: row.subject.name },
      lessonsPerWeek: row.lessons_per_week,
      teacher:
        teacher === null
          ? null
          : {
              id: teacher.id,
              lastName: teacher.last_name,
              name: teacher.name,
              middleName: teacher.middle_name,
            },
    };
  }

  private async getActiveTeacher(
    userId: string,
  ): Promise<ClassSubjectTeacherResponse> {
    const user = await this.usersService.getActiveUserById(userId);
    if (user === undefined) {
      throw new BadRequestException('Учитель не найден');
    }

    if (!user.roles.includes('teacher')) {
      throw new BadRequestException('Вести предмет может только учитель');
    }

    return {
      id: user.id,
      lastName: user.lastName,
      name: user.name,
      middleName: user.middleName,
    };
  }
}
