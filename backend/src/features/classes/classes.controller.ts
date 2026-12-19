import { CurrentUser } from '@/features/auth/decorators/current-user.decorator.js';
import { Roles } from '@/features/auth/decorators/roles.decorator.js';
import type { JwtPayload } from '@/features/auth/interfaces/jwt-payload.js';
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
import { CreateClassDto } from './dto/create-class.dto.js';
import { GetClassesQueryDto } from './dto/get-classes-query.dto.js';
import { UpdateHomeroomTeacherDto } from './dto/update-homeroom-teacher.dto.js';
import type { ClassResponse } from './interfaces/class-response.dto.js';

@Controller('classes')
export class ClassesController {
  constructor(private readonly classesService: ClassesService) {}

  @Get()
  @Roles('director', 'deputy', 'teacher')
  async getByAcademicYear(
    @Query() { academicYearId }: GetClassesQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassResponse[]> {
    return this.classesService.getByAcademicYear(academicYearId, user.roles);
  }

  @Post()
  @Roles('director', 'deputy')
  async create(@Body() dto: CreateClassDto): Promise<ClassResponse> {
    return this.classesService.create(dto);
  }

  @Patch(':id/homeroom-teacher')
  @Roles('director', 'deputy')
  async updateHomeroomTeacher(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { homeroomTeacherId }: UpdateHomeroomTeacherDto,
  ): Promise<ClassResponse> {
    return this.classesService.updateHomeroomTeacher(id, homeroomTeacherId);
  }
}
