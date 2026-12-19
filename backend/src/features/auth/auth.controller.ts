import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public } from './decorators/index.js';
import { LoginDto } from './dto/login.dto.js';
import type { AccessTokenResponse, JwtPayload } from './interfaces/index.js';
import {
  clearRefreshCookie,
  getRefreshCookie,
  setRefreshCookie,
} from './utils/refresh-cookie.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenResponse> {
    const { accessToken, refreshToken, rememberMe, expiresAt } =
      await this.authService.login(dto);
    setRefreshCookie(res, refreshToken, rememberMe, expiresAt);
    return { accessToken };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenResponse> {
    const { accessToken, refreshToken, rememberMe, expiresAt } =
      await this.authService.refresh(getRefreshCookie(req));
    setRefreshCookie(res, refreshToken, rememberMe, expiresAt);
    return { accessToken };
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(getRefreshCookie(req));
    clearRefreshCookie(res);
  }

  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logoutAll(user.sub, user.sid);
    clearRefreshCookie(res);
  }
}
