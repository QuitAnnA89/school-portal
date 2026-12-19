import { Roles } from '@/features/auth/decorators/roles.decorator.js';
import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { AcademicYearsService } from './academic-years.service.js';
import { StartNextYearDto } from './dto/start-next-year.dto.js';
import type { AcademicYearsResponse } from './interfaces/academic-years-response.dto.js';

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
}
