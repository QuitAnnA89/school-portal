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
  StartNextYearDto,
  UpdateMaxClassNumberDto,
} from './dto/index.js';
import type {
  AcademicYearResponse,
  AcademicYearsResponse,
} from './interfaces/index.js';

@Controller('academic-years')
export class AcademicYearsController {
  constructor(private readonly academicYearsService: AcademicYearsService) {}

  @Get()
  async getCurrentAndDraftYears(): Promise<AcademicYearsResponse> {
    return this.academicYearsService.getCurrentAndDraftYears();
  }

  @Post('start-next')
  @HttpCode(200)
  @Roles('director', 'deputy')
  async startNextYear(
    @Body() { currentYearId }: StartNextYearDto,
  ): Promise<AcademicYearsResponse> {
    return this.academicYearsService.startNextYear(currentYearId);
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
    );
  }
}
