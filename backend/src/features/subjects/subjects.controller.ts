import { Roles } from '@/features/auth/decorators/roles.decorator.js';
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
import { CreateSubjectDto } from './dto/create-subject.dto.js';
import { SubjectIdParamsDto } from './dto/subject-id-params.dto.js';
import { UpdateSubjectDto } from './dto/update-subject.dto.js';
import type { SubjectResponse } from './interfaces/subject-response.dto.js';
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
