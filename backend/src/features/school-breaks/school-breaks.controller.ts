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
  Query,
} from '@nestjs/common';
import {
  CreateSchoolBreakDto,
  GetSchoolBreaksQueryDto,
  SchoolBreakIdParamsDto,
  UpdateSchoolBreakDto,
} from './dto/index.js';
import type { SchoolBreakResponse } from './interfaces/index.js';
import { SchoolBreaksService } from './school-breaks.service.js';

@Controller('school-breaks')
export class SchoolBreaksController {
  constructor(private readonly schoolBreaksService: SchoolBreaksService) {}

  @Get()
  async getSchoolBreaksByAcademicYear(
    @Query() { academicYearId }: GetSchoolBreaksQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<SchoolBreakResponse[]> {
    return this.schoolBreaksService.getSchoolBreaksByAcademicYear(
      academicYearId,
      user.roles,
    );
  }

  @Post()
  @Roles('director', 'deputy')
  async createSchoolBreak(
    @Body() dto: CreateSchoolBreakDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<SchoolBreakResponse> {
    return this.schoolBreaksService.createSchoolBreak(
      dto,
      user.roles,
      user.sub,
    );
  }

  @Patch(':id')
  @Roles('director', 'deputy')
  async updateSchoolBreak(
    @Param() { id }: SchoolBreakIdParamsDto,
    @Body() dto: UpdateSchoolBreakDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<SchoolBreakResponse> {
    return this.schoolBreaksService.updateSchoolBreak(
      id,
      dto,
      user.roles,
      user.sub,
    );
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('director', 'deputy')
  async deleteSchoolBreak(
    @Param() { id }: SchoolBreakIdParamsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.schoolBreaksService.deleteSchoolBreak(id, user.roles, user.sub);
  }
}
