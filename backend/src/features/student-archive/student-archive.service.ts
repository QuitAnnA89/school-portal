import { toUserNameResponse } from '@/features/users/utils/index.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { GetStudentArchiveQueryDto } from './dto/index.js';
import type {
  StudentArchiveCardResponse,
  StudentArchiveListResponse,
} from './interfaces/index.js';
import { StudentArchiveRepository } from './student-archive.repository.js';

@Injectable()
export class StudentArchiveService {
  constructor(
    private readonly studentArchiveRepository: StudentArchiveRepository,
  ) {}

  async getStudents({
    search,
    status,
    page,
    limit,
  }: GetStudentArchiveQueryDto): Promise<StudentArchiveListResponse> {
    const { rows, total } = await this.studentArchiveRepository.findStudents(
      search,
      status,
      page,
      limit,
    );

    return {
      items: rows.map(({ student, status, lastPeriod }) => ({
        student: { ...toUserNameResponse(student), login: student.login },
        status,
        lastPeriod,
      })),
      total,
      page,
      limit,
    };
  }

  async getStudentById(studentId: string): Promise<StudentArchiveCardResponse> {
    const result =
      await this.studentArchiveRepository.findStudentById(studentId);
    if (result === undefined) {
      throw new NotFoundException('Ученик не найден');
    }

    const { student, parents, periods } = result;
    return {
      student: { ...toUserNameResponse(student), login: student.login },
      status: periods.at(0)?.archiveStatus ?? null,
      parents: parents.map(toUserNameResponse),
      periods: periods.map(({ period }) => period),
    };
  }
}
