import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  CreateStaffDismissalDto,
  PreviewStaffDismissalDto,
} from './dto/index.js';
import type {
  StaffDismissalPreviewResponse,
  StaffDismissalResponse,
} from './interfaces/index.js';
import { StaffDismissalsService } from './staff-dismissals.service.js';

@Controller('staff-dismissals')
@Roles('director')
export class StaffDismissalsController {
  constructor(
    private readonly staffDismissalsService: StaffDismissalsService,
  ) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async preview(
    @Body() dto: PreviewStaffDismissalDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StaffDismissalPreviewResponse> {
    return this.staffDismissalsService.preview(dto, user.sub);
  }

  @Post()
  async create(
    @Body() dto: CreateStaffDismissalDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StaffDismissalResponse> {
    return this.staffDismissalsService.create(dto, user.sub);
  }
}
