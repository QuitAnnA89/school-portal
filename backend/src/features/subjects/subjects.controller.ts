import { Roles } from '@/features/auth/decorators/index.js';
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
  @Roles('director', 'deputy', 'teacher')
  async getAll(): Promise<SubjectResponse[]> {
    return this.subjectsService.getAll();
  }

  @Post()
  @Roles('director', 'deputy')
  async create(@Body() dto: CreateSubjectDto): Promise<SubjectResponse> {
    return this.subjectsService.create(dto);
  }

  @Patch(':id')
  @Roles('director', 'deputy')
  async update(
    @Param() { id }: SubjectIdParamsDto,
    @Body() dto: UpdateSubjectDto,
  ): Promise<SubjectResponse> {
    return this.subjectsService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('director', 'deputy')
  async delete(@Param() { id }: SubjectIdParamsDto): Promise<void> {
    await this.subjectsService.delete(id);
  }
}
