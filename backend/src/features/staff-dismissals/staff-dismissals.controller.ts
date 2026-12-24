import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  CreateStaffDismissalDto,
  GetStaffDismissalsQueryDto,
  PreviewStaffDismissalDto,
  RehireStaffDto,
} from './dto/index.js';
import type {
  StaffDismissalPreviewResponse,
  StaffDismissalResponse,
  StaffDismissalsListResponse,
  StaffRehireResponse,
} from './interfaces/index.js';
import { StaffDismissalsService } from './staff-dismissals.service.js';

@Controller('staff-dismissals')
@Roles('director')
export class StaffDismissalsController {
  constructor(
    private readonly staffDismissalsService: StaffDismissalsService,
  ) {}

  @Get()
  async getDismissals(
    @StrictQuery(GetStaffDismissalsQueryDto) dto: GetStaffDismissalsQueryDto,
  ): Promise<StaffDismissalsListResponse> {
    return this.staffDismissalsService.getDismissals(dto);
  }

  @Post(':id/rehire')
  async rehire(
    @Param('id', ParseUUIDPipe) id: string,
    @StrictBody(RehireStaffDto) dto: RehireStaffDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StaffRehireResponse> {
    return this.staffDismissalsService.rehire(id, dto, user.sub);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async preview(
    @StrictBody(PreviewStaffDismissalDto) dto: PreviewStaffDismissalDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StaffDismissalPreviewResponse> {
    return this.staffDismissalsService.preview(dto, user.sub);
  }

  @Post()
  async create(
    @StrictBody(CreateStaffDismissalDto) dto: CreateStaffDismissalDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StaffDismissalResponse> {
    return this.staffDismissalsService.create(dto, user.sub);
  }
}
