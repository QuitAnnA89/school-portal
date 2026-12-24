import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { DeputiesService } from './deputies.service.js';
import {
  CreateDeputyDto,
  GetDeputiesQueryDto,
  PreviewDeputyDto,
} from './dto/index.js';
import type {
  DeputiesListResponse,
  DeputyPreviewResponse,
  DeputyResponse,
} from './interfaces/index.js';
import { DEPUTY_APPOINTMENT_ROLES } from './utils/index.js';

@Controller('deputies')
@Roles(...DEPUTY_APPOINTMENT_ROLES)
export class DeputiesController {
  constructor(private readonly deputiesService: DeputiesService) {}

  @Get()
  async list(
    @StrictQuery(GetDeputiesQueryDto) dto: GetDeputiesQueryDto,
  ): Promise<DeputiesListResponse> {
    return this.deputiesService.getDeputies(dto);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async preview(
    @StrictBody(PreviewDeputyDto) dto: PreviewDeputyDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<DeputyPreviewResponse> {
    return this.deputiesService.preview(dto, user.sub);
  }

  @Post()
  async create(
    @StrictBody(CreateDeputyDto) dto: CreateDeputyDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<DeputyResponse> {
    return this.deputiesService.create(dto, user.sub);
  }
}
