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
import {
  CreateSubjectDto,
  SubjectIdParamsDto,
  UpdateSubjectDto,
} from './dto/index.js';
import type { SubjectResponse } from './interfaces/index.js';
import { SubjectsService } from './subjects.service.js';

@Controller('subjects')
export class SubjectsController {
  constructor(private readonly subjectsService: SubjectsService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher', 'admin')
  async getAll(): Promise<SubjectResponse[]> {
    return this.subjectsService.getAll();
  }

  @Post()
  @Roles('director', 'deputy')
  async create(
    @Body() dto: CreateSubjectDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<SubjectResponse> {
    return this.subjectsService.create(dto, user.roles, user.sub);
  }

  @Patch(':id')
  @Roles('director', 'deputy')
  async update(
    @Param() { id }: SubjectIdParamsDto,
    @Body() dto: UpdateSubjectDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<SubjectResponse> {
    return this.subjectsService.update(id, dto, user.roles, user.sub);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('director', 'deputy')
  async delete(
    @Param() { id }: SubjectIdParamsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.subjectsService.delete(id, user.sub);
  }
}
