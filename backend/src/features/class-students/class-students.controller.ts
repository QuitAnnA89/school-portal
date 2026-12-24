import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ClassStudentsService } from './class-students.service.js';
import {
  CreateClassStudentDto,
  GetClassStudentsQueryDto,
  UpdateClassStudentDto,
} from './dto/index.js';
import type {
  ClassRosterEntryResponse,
  ClassStudentResponse,
} from './interfaces/index.js';
import {
  CLASS_ENROLLMENT_ROLES,
  CLASS_ROSTER_MANAGERS,
} from './utils/index.js';

@Controller('classes/:classId/students')
export class ClassStudentsController {
  constructor(private readonly classStudentsService: ClassStudentsService) {}

  @Get()
  @Roles(...CLASS_ROSTER_MANAGERS)
  async getByClassId(
    @Param('classId', ParseUUIDPipe) classId: string,
    @StrictQuery(GetClassStudentsQueryDto) { date }: GetClassStudentsQueryDto,
  ): Promise<ClassRosterEntryResponse[]> {
    return this.classStudentsService.getByClassId(classId, date);
  }

  @Post()
  @Roles(...CLASS_ENROLLMENT_ROLES)
  async create(
    @Param('classId', ParseUUIDPipe) classId: string,
    @StrictBody(CreateClassStudentDto) dto: CreateClassStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassStudentResponse> {
    return this.classStudentsService.create(classId, dto, user.sub);
  }

  @Patch(':enrollmentId')
  @Roles(...CLASS_ROSTER_MANAGERS)
  async updateClass(
    @Param('classId', ParseUUIDPipe) classId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @StrictBody(UpdateClassStudentDto) dto: UpdateClassStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassStudentResponse> {
    return this.classStudentsService.updateClass(
      classId,
      enrollmentId,
      dto,
      user.sub,
    );
  }
}
