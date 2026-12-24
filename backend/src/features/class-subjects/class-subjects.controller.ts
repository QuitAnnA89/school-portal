import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ClassSubjectsService } from './class-subjects.service.js';
import {
  ClassIdParamsDto,
  ClassSubjectParamsDto,
  CreateClassSubjectDto,
  UpdateClassSubjectDto,
} from './dto/index.js';
import type { ClassSubjectResponse } from './interfaces/index.js';

@Controller('classes/:classId/subjects')
export class ClassSubjectsController {
  constructor(private readonly classSubjectsService: ClassSubjectsService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher', 'admin')
  async getByClassId(
    @Param() { classId }: ClassIdParamsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassSubjectResponse[]> {
    return this.classSubjectsService.getByClassId(classId, user.roles);
  }

  @Post()
  @Roles('director', 'deputy')
  async create(
    @Param() { classId }: ClassIdParamsDto,
    @Body() dto: CreateClassSubjectDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassSubjectResponse> {
    return this.classSubjectsService.create(classId, dto, user.sub);
  }

  @Patch(':id')
  @Roles('director', 'deputy')
  async update(
    @Param() { classId, id }: ClassSubjectParamsDto,
    @Body() dto: UpdateClassSubjectDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassSubjectResponse> {
    return this.classSubjectsService.update(classId, id, dto, user.sub);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('director', 'deputy')
  async delete(
    @Param() { classId, id }: ClassSubjectParamsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.classSubjectsService.delete(classId, id, user.sub);
  }
}
