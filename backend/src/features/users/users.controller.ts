import { ReloginRequiredException } from '@/common/exceptions/relogin-required.exception.js';
import { CurrentUser } from '@/features/auth/decorators/current-user.decorator.js';
import type { JwtPayload } from '@/features/auth/interfaces/jwt-payload.js';
import { Controller, Get } from '@nestjs/common';
import type { ResponseUser } from './interfaces/user-response.dto.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  async me(@CurrentUser() user: JwtPayload): Promise<ResponseUser> {
    const profile = await this.usersService.getMe(user.sub);

    if (profile === undefined) {
      throw new ReloginRequiredException();
    }

    return profile;
  }
}
