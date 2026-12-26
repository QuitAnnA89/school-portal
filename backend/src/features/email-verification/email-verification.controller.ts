import { StrictBody } from '@/common/decorators/index.js';
import {
  CurrentUser,
  Public,
  Roles,
} from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { ADULT_ROLES, ROLE_GRANTORS } from '@/features/users/utils/index.js';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ConfirmEmailVerificationDto,
  RequestEmailVerificationDto,
} from './dto/index.js';
import { EmailVerificationService } from './email-verification.service.js';
import type { EmailVerificationResponse } from './interfaces/index.js';

@Controller()
export class EmailVerificationController {
  constructor(
    private readonly emailVerificationService: EmailVerificationService,
  ) {}

  @Get('auth/email')
  @Roles(...ADULT_ROLES, ...ROLE_GRANTORS)
  @Header('Cache-Control', 'no-store')
  async getEmail(
    @CurrentUser() user: JwtPayload,
  ): Promise<EmailVerificationResponse> {
    return this.emailVerificationService.getEmail(user.sub);
  }

  @Post('auth/email/request')
  @Roles(...ADULT_ROLES, ...ROLE_GRANTORS)
  @HttpCode(HttpStatus.ACCEPTED)
  async requestOwnEmail(
    @StrictBody(RequestEmailVerificationDto) dto: RequestEmailVerificationDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.emailVerificationService.requestEmail(
      user.sub,
      user.sid,
      dto.email,
    );
  }

  @Post('users/:userId/email')
  @Roles(...ROLE_GRANTORS)
  @HttpCode(HttpStatus.ACCEPTED)
  async requestUserEmail(
    @Param('userId', ParseUUIDPipe) userId: string,
    @StrictBody(RequestEmailVerificationDto) dto: RequestEmailVerificationDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.emailVerificationService.requestOtherEmail(
      user.sub,
      user.sid,
      userId,
      dto.email,
    );
  }

  @Post('auth/email/confirm')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async confirmEmail(
    @StrictBody(ConfirmEmailVerificationDto) dto: ConfirmEmailVerificationDto,
  ): Promise<void> {
    await this.emailVerificationService.confirmEmail(dto.token);
  }
}
