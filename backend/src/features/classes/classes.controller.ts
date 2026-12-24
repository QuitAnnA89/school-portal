import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ClassesService } from './classes.service.js';
import {
  CreateClassDto,
  GetClassesQueryDto,
  UpdateHomeroomTeacherDto,
} from './dto/index.js';
import type { ClassResponse } from './interfaces/index.js';

@Controller('classes')
export class ClassesController {
  constructor(private readonly classesService: ClassesService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher', 'admin')
  async getByAcademicYear(
    @Query() { academicYearId }: GetClassesQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassResponse[]> {
    return this.classesService.getByAcademicYear(academicYearId, user.roles);
  }

  @Post()
  @Roles('director', 'deputy')
  async create(
    @Body() dto: CreateClassDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassResponse> {
    return this.classesService.create(dto, user.sub);
  }

  @Patch(':id/homeroom-teacher')
  @Roles('director', 'deputy')
  async updateHomeroomTeacher(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { homeroomTeacherId }: UpdateHomeroomTeacherDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassResponse> {
    return this.classesService.updateHomeroomTeacher(
      id,
      homeroomTeacherId,
      user.sub,
    );
  }
}
