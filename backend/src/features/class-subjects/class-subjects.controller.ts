import { CurrentUser } from '@/features/auth/decorators/current-user.decorator.js';
import { Roles } from '@/features/auth/decorators/roles.decorator.js';
import type { JwtPayload } from '@/features/auth/interfaces/jwt-payload.js';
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
import { ClassIdParamsDto } from './dto/class-id-params.dto.js';
import { ClassSubjectParamsDto } from './dto/class-subject-params.dto.js';
import { CreateClassSubjectDto } from './dto/create-class-subject.dto.js';
import { UpdateClassSubjectDto } from './dto/update-class-subject.dto.js';
import type { ClassSubjectResponse } from './interfaces/class-subject-response.dto.js';

@Controller('classes/:classId/subjects')
export class ClassSubjectsController {
  constructor(private readonly classSubjectsService: ClassSubjectsService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher')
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
  ): Promise<ClassSubjectResponse> {
    return this.classSubjectsService.create(classId, dto);
  }

  @Patch(':id')
  @Roles('director', 'deputy')
  async update(
    @Param() { classId, id }: ClassSubjectParamsDto,
    @Body() dto: UpdateClassSubjectDto,
  ): Promise<ClassSubjectResponse> {
    return this.classSubjectsService.update(classId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('director', 'deputy')
  async delete(@Param() { classId, id }: ClassSubjectParamsDto): Promise<void> {
    await this.classSubjectsService.delete(classId, id);
  }
}
