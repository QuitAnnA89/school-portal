import { StrictBody } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CreateParentStudentDto } from './dto/index.js';
import { FAMILY_EDITORS } from './family-editors.js';
import type {
  ChildResponse,
  ParentResponse,
  ParentStudentResponse,
} from './interfaces/index.js';
import { ParentStudentsService } from './parent-students.service.js';

@Controller('users')
export class ParentStudentsController {
  constructor(private readonly parentStudentsService: ParentStudentsService) {}

  @Get('me/children')
  @Roles('parent')
  async getMyChildren(
    @CurrentUser() user: JwtPayload,
  ): Promise<ChildResponse[]> {
    return this.parentStudentsService.getChildren(user.sub);
  }

  @Get(':parentId/children')
  @Roles(...FAMILY_EDITORS)
  async getChildren(
    @Param('parentId', ParseUUIDPipe) parentId: string,
  ): Promise<ChildResponse[]> {
    return this.parentStudentsService.getChildren(parentId);
  }

  @Get(':studentId/parents')
  @Roles(...FAMILY_EDITORS)
  async getParents(
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ): Promise<ParentResponse[]> {
    return this.parentStudentsService.getParents(studentId);
  }

  @Post(':parentId/children')
  @Roles(...FAMILY_EDITORS)
  async createLink(
    @Param('parentId', ParseUUIDPipe) parentId: string,
    @StrictBody(CreateParentStudentDto) { studentId }: CreateParentStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ParentStudentResponse> {
    return this.parentStudentsService.createLink(parentId, studentId, user.sub);
  }

  @Delete(':parentId/children/:studentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(...FAMILY_EDITORS)
  async deleteLink(
    @Param('parentId', ParseUUIDPipe) parentId: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    return this.parentStudentsService.deleteLink(parentId, studentId, user.sub);
  }
}
