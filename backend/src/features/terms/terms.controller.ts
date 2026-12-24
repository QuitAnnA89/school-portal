import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { GetTermsQueryDto, SaveTermsDto } from './dto/index.js';
import type { TermResponse } from './interfaces/index.js';
import { TermsService } from './terms.service.js';

@Controller('terms')
export class TermsController {
  constructor(private readonly termsService: TermsService) {}

  @Get()
  async getByAcademicYear(
    @Query() { academicYearId }: GetTermsQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<TermResponse[]> {
    return this.termsService.getByAcademicYear(academicYearId, user.roles);
  }

  @Put()
  @Roles('director', 'deputy')
  async save(
    @Body() dto: SaveTermsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<TermResponse[]> {
    return this.termsService.save(dto, user.sub);
  }
}
