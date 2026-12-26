import { StrictBody } from '@/common/decorators/index.js';
import { EmptyBodyPipe } from '@/common/pipes/index.js';
import {
  CurrentUser,
  Public,
  Roles,
} from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { clearRefreshCookie } from '@/features/auth/utils/index.js';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  IssueTemporaryPasswordDto,
  ResetPasswordDto,
} from './dto/index.js';
import type { TemporaryPasswordResponse } from './interfaces/index.js';
import { PasswordsService } from './passwords.service.js';

@Controller('auth')
export class PasswordsController {
  constructor(private readonly passwordsService: PasswordsService) {}

  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('Cache-Control', 'no-store')
  async forgotPassword(
    @StrictBody(ForgotPasswordDto) dto: ForgotPasswordDto,
    @Ip() ip: string | undefined,
  ): Promise<void> {
    await this.passwordsService.forgotPassword(dto.email, ip);
  }

  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async resetPassword(
    @StrictBody(ResetPasswordDto) dto: ResetPasswordDto,
  ): Promise<void> {
    await this.passwordsService.resetPassword(dto);
  }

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

  @Post('generate-temporary-password')
  @Roles('deputy', 'director', 'admin')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  generateTemporaryPassword(
    @Body(EmptyBodyPipe) _body: unknown,
  ): TemporaryPasswordResponse {
    return this.passwordsService.generateTemporaryPassword();
  }

  @Post('issue-temporary-password')
  @Roles('parent', 'deputy', 'director', 'admin')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async issueTemporaryPassword(
    @StrictBody(IssueTemporaryPasswordDto) dto: IssueTemporaryPasswordDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<TemporaryPasswordResponse> {
    return this.passwordsService.issueTemporaryPassword(
      dto.userId,
      user.sub,
      user.sid,
    );
  }
}
