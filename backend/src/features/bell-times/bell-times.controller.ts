import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { BellTimesService } from './bell-times.service.js';
import {
  BellScheduleParamsDto,
  CopyBellTimesDto,
  GetBellTimesQueryDto,
  SaveBellTimesDto,
  ShortenBellTimesDto,
} from './dto/index.js';
import type {
  BellScheduleResponse,
  BellTimesPreviewResponse,
} from './interfaces/index.js';

@Controller('bell-times')
export class BellTimesController {
  constructor(private readonly bellTimesService: BellTimesService) {}

  @Get()
  @Roles('deputy')
  async getBellTimes(
    @Query() query: GetBellTimesQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<BellScheduleResponse[]> {
    return this.bellTimesService.getBellTimes(query, user.roles);
  }

  @Put()
  @Roles('deputy')
  async saveBellTimes(
    @Body() dto: SaveBellTimesDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<BellScheduleResponse[]> {
    return this.bellTimesService.saveBellTimes(dto, user.roles, user.sub);
  }

  @Post('copy')
  @HttpCode(200)
  @Roles('deputy')
  async previewBellTimesCopy(
    @Body() dto: CopyBellTimesDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<BellTimesPreviewResponse> {
    return this.bellTimesService.previewBellTimesCopy(dto, user.roles);
  }

  @Post('shorten')
  @HttpCode(200)
  @Roles('deputy')
  async previewShortDay(
    @Body() dto: ShortenBellTimesDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<BellTimesPreviewResponse> {
    return this.bellTimesService.previewShortDay(dto, user.roles);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('deputy')
  async deleteBellSchedule(
    @Param() { id }: BellScheduleParamsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.bellTimesService.deleteBellSchedule(id, user.roles, user.sub);
  }
}
