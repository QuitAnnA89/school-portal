import { Roles } from '@/features/auth/decorators/index.js';
import { Controller, Get, Query } from '@nestjs/common';
import { GetGradeTypesQueryDto } from './dto/index.js';
import { GradeTypesService } from './grade-types.service.js';
import type { GradeTypeResponse } from './interfaces/index.js';

@Controller('grade-types')
export class GradeTypesController {
  constructor(private readonly gradeTypesService: GradeTypesService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher', 'admin')
  async getAll(
    @Query() { subjectId, additionalOnly }: GetGradeTypesQueryDto,
  ): Promise<GradeTypeResponse[]> {
    return this.gradeTypesService.getAll(subjectId, additionalOnly === 'true');
  }
}
