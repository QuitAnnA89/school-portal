import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { EmptyBodyPipe } from '@/common/pipes/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { AdministratorsService } from './administrators.service.js';
import {
  CreateAdminChangeDto,
  GetAdminTransfersQueryDto,
  PreviewAdminChangeDto,
} from './dto/index.js';
import type {
  AdminChangePreviewResponse,
  AdminChangeResponse,
  AdminTransfersResponse,
} from './interfaces/index.js';

@Controller('administrators')
export class AdministratorsController {
  constructor(private readonly administratorsService: AdministratorsService) {}

  @Post('preview')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  async preview(
    @StrictBody(PreviewAdminChangeDto) dto: PreviewAdminChangeDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminChangePreviewResponse> {
    return this.administratorsService.preview(dto, user.sub);
  }

  @Post()
  @Roles('admin')
  async create(
    @StrictBody(CreateAdminChangeDto) dto: CreateAdminChangeDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminChangeResponse> {
    return this.administratorsService.create(dto, user.sub);
  }

  @Get('transfers')
  async listTransfers(
    @StrictQuery(GetAdminTransfersQueryDto) dto: GetAdminTransfersQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminTransfersResponse> {
    return this.administratorsService.getTransfers(dto, user.sub);
  }

  @Post('transfers/:id/accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminChangeResponse> {
    return this.administratorsService.decideTransfer(id, user.sub, 'accept');
  }

  @Post('transfers/:id/cancel')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminChangeResponse> {
    return this.administratorsService.decideTransfer(id, user.sub, 'cancel');
  }
}
