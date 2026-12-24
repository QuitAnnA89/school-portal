import { StrictBody } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { AcademicYearsService } from './academic-years.service.js';
import {
  AcademicYearIdParamsDto,
  PreviewNextYearDto,
  StartNextYearDto,
  UpdateMaxClassNumberDto,
} from './dto/index.js';
import type {
  AcademicYearResponse,
  AcademicYearsResponse,
  CurrentAcademicYearResponse,
  NextYearPreviewResponse,
} from './interfaces/index.js';

@Controller('academic-years')
export class AcademicYearsController {
  constructor(private readonly academicYearsService: AcademicYearsService) {}

  @Get()
  async getAccessibleYears(
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearsResponse | CurrentAcademicYearResponse> {
    return this.academicYearsService.getAccessibleYears(user.roles);
  }

  @Get('archive')
  @Roles('director', 'deputy')
  async getArchive(
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearResponse[]> {
    return this.academicYearsService.getArchive(user.roles);
  }

  @Post('start-next/preview')
  @HttpCode(200)
  @Roles('director', 'deputy')
  async previewNextYear(
    @StrictBody(PreviewNextYearDto) { currentYearId }: PreviewNextYearDto,
  ): Promise<NextYearPreviewResponse> {
    return this.academicYearsService.previewNextYear(currentYearId);
  }

  @Post('start-next')
  @HttpCode(200)
  @Roles('director', 'deputy')
  async startNextYear(
    @StrictBody(StartNextYearDto) dto: StartNextYearDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearsResponse> {
    return this.academicYearsService.startNextYear(dto, user.sub);
  }

  @Patch(':id/max-class-number')
  @Roles('director', 'deputy')
  async updateMaxClassNumber(
    @Param() { id }: AcademicYearIdParamsDto,
    @Body() { maxClassNumber }: UpdateMaxClassNumberDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AcademicYearResponse> {
    return this.academicYearsService.updateMaxClassNumber(
      id,
      maxClassNumber,
      user.roles,
      user.sub,
    );
  }
}
