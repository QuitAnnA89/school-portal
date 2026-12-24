import type { Role, Weekday } from '@/infrastructure/db/schema/index.js';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UpdateTeacherWorkingDaysDto } from './dto/index.js';
import type { TeacherWorkingDaysResponse } from './interfaces/index.js';
import { TeacherWorkingDaysRepository } from './teacher-working-days.repository.js';

type TeacherWorkingDaysRow = Awaited<
  ReturnType<TeacherWorkingDaysRepository['findTeachersWorkingDays']>
>[number];

@Injectable()
export class TeacherWorkingDaysService {
  constructor(
    private readonly teacherWorkingDaysRepository: TeacherWorkingDaysRepository,
  ) {}

  async getTeachersWorkingDays(
    roles: Role[],
  ): Promise<TeacherWorkingDaysResponse[]> {
    if (!roles.includes('deputy') && !roles.includes('director')) {
      throw new ForbiddenException(
        'Графиками учителей могут управлять только завуч и директор',
      );
    }

    const rows =
      await this.teacherWorkingDaysRepository.findTeachersWorkingDays();
    return rows.map((row) => this.toResponse(row));
  }

  async getMyWorkingDays(
    teacherId: string,
    roles: Role[],
  ): Promise<TeacherWorkingDaysResponse> {
    if (!roles.includes('teacher')) {
      throw new ForbiddenException(
        'Просматривать свой график может только учитель',
      );
    }

    const row =
      await this.teacherWorkingDaysRepository.findTeacherWorkingDays(teacherId);
    if (row === undefined) {
      throw new NotFoundException('Учитель не найден');
    }
    return this.toResponse(row);
  }

  async updateTeacherWorkingDays(
    teacherId: string,
    { weekdays }: UpdateTeacherWorkingDaysDto,
    roles: Role[],
    actorId: string,
  ): Promise<TeacherWorkingDaysResponse> {
    if (!roles.includes('deputy') && !roles.includes('director')) {
      throw new ForbiddenException(
        'Графиками учителей могут управлять только завуч и директор',
      );
    }

    const row =
      await this.teacherWorkingDaysRepository.updateTeacherWorkingDays(
        teacherId,
        weekdays,
        actorId,
      );
    if (row === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (row === undefined) {
      throw new NotFoundException('Учитель не найден');
    }
    return this.toResponse(row);
  }

  async isTeacherWorkingDay(
    teacherId: string,
    weekday: Weekday,
  ): Promise<boolean> {
    const day = await this.teacherWorkingDaysRepository.findTeacherWorkingDay(
      teacherId,
      weekday,
    );
    return day !== undefined;
  }

  private toResponse(row: TeacherWorkingDaysRow): TeacherWorkingDaysResponse {
    return {
      teacherId: row.id,
      lastName: row.last_name,
      name: row.name,
      middleName: row.middle_name,
      weekdays: row.weekdays,
    };
  }
}
