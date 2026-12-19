import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import { UsersService } from '@/features/users/users.service.js';
import type { Role, SchoolClass } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassesRepository } from './classes.repository.js';
import type { CreateClassDto } from './dto/create-class.dto.js';
import type { ClassResponse } from './interfaces/class-response.dto.js';
import type { HomeroomTeacherResponse } from './interfaces/homeroom-teacher-response.dto.js';

@Injectable()
export class ClassesService {
  constructor(
    private readonly classesRepository: ClassesRepository,
    private readonly academicYearsService: AcademicYearsService,
    private readonly usersService: UsersService,
  ) {}

  async getByAcademicYear(
    academicYearId: number,
    userRoles: Role[],
  ): Promise<ClassResponse[]> {
    const year = await this.academicYearsService.getById(academicYearId);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }

    const canViewAnyYear = userRoles.some(
      (role) => role === 'admin' || role === 'director' || role === 'deputy',
    );
    if (!canViewAnyYear && year.status !== 'current') {
      throw new ForbiddenException('Нет доступа к классам этого учебного года');
    }

    const rows =
      await this.classesRepository.findByAcademicYearId(academicYearId);
    return rows.map((row) => {
      const teacher = row.homeroom_teacher;
      return this.toResponse(
        row,
        teacher === null
          ? null
          : {
              id: teacher.id,
              lastName: teacher.last_name,
              name: teacher.name,
              middleName: teacher.middle_name,
            },
      );
    });
  }

  async getById(
    classId: string,
  ): Promise<{ id: string; academicYearId: number } | undefined> {
    const schoolClass = await this.classesRepository.findById(classId);
    if (schoolClass === undefined) {
      return undefined;
    }
    return { id: schoolClass.id, academicYearId: schoolClass.academic_year_id };
  }

  async create(dto: CreateClassDto): Promise<ClassResponse> {
    const closedMessage = 'Нельзя создавать классы в закрытом учебном году';
    const year = await this.academicYearsService.getById(dto.academicYearId);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(closedMessage);
    }

    const homeroomTeacher =
      dto.homeroomTeacherId == null
        ? null
        : await this.getActiveTeacher(dto.homeroomTeacherId);

    const created = await this.classesRepository.create({
      class_number: dto.classNumber,
      academic_year_id: dto.academicYearId,
      homeroom_teacher_id: homeroomTeacher?.id ?? null,
    });
    if (created === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (created === 'year-closed') {
      throw new ConflictException(closedMessage);
    }

    return this.toResponse(created, homeroomTeacher);
  }

  async updateHomeroomTeacher(
    classId: string,
    homeroomTeacherId: string | null,
  ): Promise<ClassResponse> {
    const schoolClass = await this.classesRepository.findById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    const closedMessage = 'Нельзя изменять классы в закрытом учебном году';
    const year = await this.academicYearsService.getById(
      schoolClass.academic_year_id,
    );
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(closedMessage);
    }

    const homeroomTeacher =
      homeroomTeacherId === null
        ? null
        : await this.getActiveTeacher(homeroomTeacherId);

    const updated = await this.classesRepository.updateHomeroomTeacher(
      classId,
      schoolClass.academic_year_id,
      homeroomTeacherId,
    );
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException(closedMessage);
    }
    if (updated === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    return this.toResponse(updated, homeroomTeacher);
  }

  private toResponse(
    row: Pick<SchoolClass, 'id' | 'class_number' | 'academic_year_id'>,
    homeroomTeacher: HomeroomTeacherResponse | null,
  ): ClassResponse {
    return {
      id: row.id,
      classNumber: row.class_number,
      academicYearId: row.academic_year_id,
      homeroomTeacher,
    };
  }

  private async getActiveTeacher(
    userId: string,
  ): Promise<HomeroomTeacherResponse> {
    const user = await this.usersService.getActiveUserById(userId);
    if (user === undefined) {
      throw new BadRequestException('Учитель не найден');
    }

    if (!user.roles.includes('teacher')) {
      throw new BadRequestException(
        'Классным руководителем может быть только учитель',
      );
    }

    return {
      id: user.id,
      lastName: user.lastName,
      name: user.name,
      middleName: user.middleName,
    };
  }
}
