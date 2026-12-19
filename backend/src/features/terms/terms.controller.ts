import { CurrentUser } from '@/features/auth/decorators/current-user.decorator.js';
import { Roles } from '@/features/auth/decorators/roles.decorator.js';
import type { JwtPayload } from '@/features/auth/interfaces/jwt-payload.js';
import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { GetTermsQueryDto } from './dto/get-terms-query.dto.js';
import { SaveTermsDto } from './dto/save-terms.dto.js';
import type { TermResponse } from './interfaces/term-response.dto.js';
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
  async save(@Body() dto: SaveTermsDto): Promise<TermResponse[]> {
    return this.termsService.save(dto);
  }
}
