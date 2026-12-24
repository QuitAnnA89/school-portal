import { StrictQuery } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CLASS_STUDENT_EDITORS } from './class-student-editors.js';
import { ClassStudentsService } from './class-students.service.js';
import {
  CreateClassStudentDto,
  GetClassStudentsQueryDto,
} from './dto/index.js';
import type {
  ClassRosterEntryResponse,
  ClassStudentResponse,
} from './interfaces/index.js';

@Controller('classes/:classId/students')
@Roles(...CLASS_STUDENT_EDITORS)
export class ClassStudentsController {
  constructor(private readonly classStudentsService: ClassStudentsService) {}

  @Get()
  async getByClassId(
    @Param('classId', ParseUUIDPipe) classId: string,
    @StrictQuery(GetClassStudentsQueryDto) { date }: GetClassStudentsQueryDto,
  ): Promise<ClassRosterEntryResponse[]> {
    return this.classStudentsService.getByClassId(classId, date);
  }

  @Post()
  async create(
    @Param('classId', ParseUUIDPipe) classId: string,
    @Body() dto: CreateClassStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassStudentResponse> {
    return this.classStudentsService.create(classId, dto, user.sub);
  }
}
