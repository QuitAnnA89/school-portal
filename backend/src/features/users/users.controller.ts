import { ReloginRequiredException } from '@/common/exceptions/index.js';
import { CurrentUser } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { Controller, Get } from '@nestjs/common';
import type { ResponseUser } from './interfaces/index.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  async me(@CurrentUser() user: JwtPayload): Promise<ResponseUser> {
    const profile = await this.usersService.getMe(user.sub, user.roles);

    if (profile === undefined) {
      throw new ReloginRequiredException();
    }

    return profile;
  }
}
