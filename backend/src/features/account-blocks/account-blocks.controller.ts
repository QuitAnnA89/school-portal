import { StrictQuery } from '@/common/decorators/index.js';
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
import { AccountBlocksService } from './account-blocks.service.js';
import {
  CreateAccountBlockDto,
  GetAccountBlocksQueryDto,
} from './dto/index.js';
import type {
  AccountBlockResponse,
  AccountBlocksListResponse,
  UnblockedAccountResponse,
} from './interfaces/index.js';
import { AccountBlockBody } from './utils/index.js';

@Controller('account-blocks')
@Roles('deputy', 'director', 'admin')
export class AccountBlocksController {
  constructor(private readonly accountBlocksService: AccountBlocksService) {}

  @Post()
  async create(
    @AccountBlockBody() dto: CreateAccountBlockDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AccountBlockResponse> {
    return this.accountBlocksService.create(dto, user.sub);
  }

  @Get()
  async list(
    @StrictQuery(GetAccountBlocksQueryDto) dto: GetAccountBlocksQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<AccountBlocksListResponse> {
    return this.accountBlocksService.getAccountBlocks(dto, user);
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.OK)
  async unblock(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<UnblockedAccountResponse> {
    return this.accountBlocksService.unblock(id, user.sub);
  }
}
