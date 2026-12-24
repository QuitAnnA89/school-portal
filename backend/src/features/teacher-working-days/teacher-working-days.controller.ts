import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { UpdateTeacherWorkingDaysDto } from './dto/index.js';
import type { TeacherWorkingDaysResponse } from './interfaces/index.js';
import { TeacherWorkingDaysService } from './teacher-working-days.service.js';

@Controller('teacher-working-days')
export class TeacherWorkingDaysController {
  constructor(
    private readonly teacherWorkingDaysService: TeacherWorkingDaysService,
  ) {}

  @Get()
  @Roles('deputy', 'director')
  async getTeachersWorkingDays(
    @CurrentUser() user: JwtPayload,
  ): Promise<TeacherWorkingDaysResponse[]> {
    return this.teacherWorkingDaysService.getTeachersWorkingDays(user.roles);
  }

  @Get('me')
  @Roles('teacher')
  async getMyWorkingDays(
    @CurrentUser() user: JwtPayload,
  ): Promise<TeacherWorkingDaysResponse> {
    return this.teacherWorkingDaysService.getMyWorkingDays(
      user.sub,
      user.roles,
    );
  }

  @Put(':teacherId')
  @Roles('deputy', 'director')
  async updateTeacherWorkingDays(
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() dto: UpdateTeacherWorkingDaysDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<TeacherWorkingDaysResponse> {
    return this.teacherWorkingDaysService.updateTeacherWorkingDays(
      teacherId,
      dto,
      user.roles,
      user.sub,
    );
  }
}
