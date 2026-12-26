import { StrictBody } from '@/common/decorators/index.js';
import { CurrentUser } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { clearRefreshCookie } from '@/features/auth/utils/index.js';
import { Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ChangePasswordDto } from './dto/index.js';
import { PasswordsService } from './passwords.service.js';

@Controller('auth')
export class PasswordsController {
  constructor(private readonly passwordsService: PasswordsService) {}

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @StrictBody(ChangePasswordDto) dto: ChangePasswordDto,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.passwordsService.changePassword(user.sub, user.sid, dto);
    clearRefreshCookie(res);
  }
}
