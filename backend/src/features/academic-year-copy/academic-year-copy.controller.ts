import { AcademicYearIdParamsDto } from '@/features/academic-years/dto/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { AcademicYearCopyService } from './academic-year-copy.service.js';
import {
  CopyAcademicYearDto,
  PreviewAcademicYearCopyDto,
} from './dto/index.js';
import type { AcademicYearCopyResponse } from './interfaces/index.js';

@Controller('academic-years/:id/copy')
@Roles('director', 'deputy')
export class AcademicYearCopyController {
  constructor(
    private readonly academicYearCopyService: AcademicYearCopyService,
  ) {}

  @Post('preview')
  @HttpCode(200)
  async preview(
    @Param() { id }: AcademicYearIdParamsDto,
    @Body() dto: PreviewAcademicYearCopyDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearCopyResponse> {
    return this.academicYearCopyService.preview(id, dto, user.roles);
  }

  @Post()
  @HttpCode(200)
  async copy(
    @Param() { id }: AcademicYearIdParamsDto,
    @Body() dto: CopyAcademicYearDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearCopyResponse> {
    return this.academicYearCopyService.copy(id, dto, user.roles, user.sub);
  }
}
