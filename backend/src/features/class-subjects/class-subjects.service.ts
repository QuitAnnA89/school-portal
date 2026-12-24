import { canViewAcademicYear } from '@/features/academic-years/utils/index.js';
import { ClassesService } from '@/features/classes/index.js';
import { SubjectsService } from '@/features/subjects/index.js';
import { UsersService } from '@/features/users/index.js';
import type { Role } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassSubjectsRepository } from './class-subjects.repository.js';
import type {
  CreateClassSubjectDto,
  UpdateClassSubjectDto,
} from './dto/index.js';
import type { ClassSubjectResponse } from './interfaces/index.js';

@Injectable()
export class ClassSubjectsService {
  constructor(
    private readonly classSubjectsRepository: ClassSubjectsRepository,
    private readonly classesService: ClassesService,
    private readonly subjectsService: SubjectsService,
    private readonly usersService: UsersService,
  ) {}

  async getByClassId(
    classId: string,
    userRoles: Role[],
  ): Promise<ClassSubjectResponse[]> {
    const year = await this.classesService.getYearForClass(classId);

    if (!canViewAcademicYear(year.status, userRoles)) {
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
    actorId: string,
  ): Promise<ClassSubjectResponse> {
    const academicYearId = await this.getWritableYearId(classId);

    const subject = await this.subjectsService.getById(dto.subjectId);
    if (subject === undefined) {
      throw new BadRequestException('Предмет не найден');
    }

    const teacherId =
      dto.teacherId == null
        ? null
        : await this.getActiveTeacherId(dto.teacherId);

    const created = await this.classSubjectsRepository.create(
      academicYearId,
      {
        class_id: classId,
        subject_id: subject.id,
        teacher_id: teacherId,
        lessons_per_week: dto.lessonsPerWeek,
      },
      actorId,
    );
    if (created === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (created === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (created === 'forbidden') {
      throw new ForbiddenException(
        'Недостаточно прав для изменения назначений в классах',
      );
    }
    if (created === 'teacher-not-found') {
      throw new BadRequestException('Учитель не найден');
    }
    if (created === 'subject-not-found') {
      throw new BadRequestException('Предмет не найден');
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
    actorId: string,
  ): Promise<ClassSubjectResponse> {
    if (dto.lessonsPerWeek === undefined && dto.teacherId === undefined) {
      throw new BadRequestException(
        'Нужно передать lessonsPerWeek или teacherId',
      );
    }

    const academicYearId = await this.getWritableYearId(classId);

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
      data.teacher_id = await this.getActiveTeacherId(dto.teacherId);
    } else if (dto.teacherId === null) {
      data.teacher_id = null;
    }

    const updated = await this.classSubjectsRepository.update(
      academicYearId,
      classId,
      id,
      data,
      actorId,
    );
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (updated === 'forbidden') {
      throw new ForbiddenException(
        'Недостаточно прав для изменения назначений в классах',
      );
    }
    if (updated === 'teacher-not-found') {
      throw new BadRequestException('Учитель не найден');
    }
    if (updated === undefined) {
      throw new NotFoundException('Предмет класса не найден');
    }

    return this.toResponse(updated);
  }

  async delete(classId: string, id: number, actorId: string): Promise<void> {
    const academicYearId = await this.getWritableYearId(classId);

    const deleted = await this.classSubjectsRepository.delete(
      academicYearId,
      classId,
      id,
      actorId,
    );
    if (deleted === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (deleted === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }
    if (deleted === 'forbidden') {
      throw new ForbiddenException(
        'Недостаточно прав для изменения назначений в классах',
      );
    }
    if (deleted === undefined) {
      throw new NotFoundException('Предмет класса не найден');
    }
  }

  private async getWritableYearId(classId: string): Promise<number> {
    const year = await this.classesService.getYearForClass(classId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять предметы классов в закрытом учебном году',
      );
    }

    return year.id;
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

  private async getActiveTeacherId(userId: string): Promise<string> {
    const roles = await this.usersService.getActiveUserRoles(userId);
    if (roles === undefined) {
      throw new BadRequestException('Учитель не найден');
    }

    if (!roles.includes('teacher')) {
      throw new BadRequestException('Вести предмет может только учитель');
    }

    return userId;
  }
}
