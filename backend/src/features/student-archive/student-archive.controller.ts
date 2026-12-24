import { StrictQuery } from '@/common/decorators/index.js';
import { Roles } from '@/features/auth/decorators/index.js';
import { CLASS_ROSTER_MANAGERS } from '@/features/class-students/utils/index.js';
import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { GetStudentArchiveQueryDto } from './dto/index.js';
import type {
  StudentArchiveCardResponse,
  StudentArchiveListResponse,
} from './interfaces/index.js';
import { StudentArchiveService } from './student-archive.service.js';

@Controller('student-archive')
@Roles(...CLASS_ROSTER_MANAGERS)
export class StudentArchiveController {
  constructor(private readonly studentArchiveService: StudentArchiveService) {}

  @Get()
  async list(
    @StrictQuery(GetStudentArchiveQueryDto) dto: GetStudentArchiveQueryDto,
  ): Promise<StudentArchiveListResponse> {
    return this.studentArchiveService.getStudents(dto);
  }

  @Get(':studentId')
  async getById(
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ): Promise<StudentArchiveCardResponse> {
    return this.studentArchiveService.getStudentById(studentId);
  }
}
