import { AcademicYearsService } from '@/features/academic-years/index.js';
import { UsersService } from '@/features/users/index.js';
import type {
  AcademicYearStatus,
  Role,
  SchoolClass,
} from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassesRepository } from './classes.repository.js';
import type { CreateClassDto } from './dto/index.js';
import type { ClassResponse } from './interfaces/index.js';
import type { HomeroomTeacherResponse } from './interfaces/index.js';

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

  async getYearForClass(
    classId: string,
  ): Promise<{ id: number; status: AcademicYearStatus }> {
    const schoolClass = await this.classesRepository.findWithYearById(classId);
    if (schoolClass === undefined) {
      throw new NotFoundException('Класс не найден');
    }
    if (schoolClass.year_status === null) {
      throw new NotFoundException('Учебный год не найден');
    }

    return {
      id: schoolClass.academic_year_id,
      status: schoolClass.year_status,
    };
  }

  async create(dto: CreateClassDto): Promise<ClassResponse> {
    const year = await this.academicYearsService.getById(dto.academicYearId);
    if (year === undefined) {
      throw new NotFoundException('Учебный год не найден');
    }
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя создавать классы в закрытом учебном году',
      );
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
      throw new ConflictException(
        'Нельзя создавать классы в закрытом учебном году',
      );
    }
    if (created === 'class-above-limit') {
      throw new ConflictException(
        'Номер класса превышает выпускной класс этого учебного года',
      );
    }

    return this.toResponse(created, homeroomTeacher);
  }

  async updateHomeroomTeacher(
    classId: string,
    homeroomTeacherId: string | null,
  ): Promise<ClassResponse> {
    const year = await this.getYearForClass(classId);
    if (year.status === 'closed') {
      throw new ConflictException(
        'Нельзя изменять классы в закрытом учебном году',
      );
    }

    const homeroomTeacher =
      homeroomTeacherId === null
        ? null
        : await this.getActiveTeacher(homeroomTeacherId);

    const updated = await this.classesRepository.updateHomeroomTeacher(
      classId,
      year.id,
      homeroomTeacherId,
    );
    if (updated === 'year-not-found') {
      throw new NotFoundException('Учебный год не найден');
    }
    if (updated === 'year-closed') {
      throw new ConflictException(
        'Нельзя изменять классы в закрытом учебном году',
      );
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
    const user = await this.usersService.getActiveUserNameAndRoles(userId);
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
