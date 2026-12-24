import { ReloginRequiredException } from '@/common/exceptions/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { UsersQuery } from './decorators/index.js';
import {
  CreateAdultDto,
  CreateStudentDto,
  GetUsersQueryDto,
  SuggestStudentLoginDto,
} from './dto/index.js';
import type {
  ResponseUser,
  StudentLoginResponse,
  UsersListResponse,
} from './interfaces/index.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles('deputy', 'director', 'admin')
  async list(@UsersQuery() dto: GetUsersQueryDto): Promise<UsersListResponse> {
    return this.usersService.getUsers(dto);
  }

  @Post('students/suggest-login')
  @HttpCode(HttpStatus.OK)
  @Roles('deputy', 'director', 'admin')
  async suggestStudentLogin(
    @Body() dto: SuggestStudentLoginDto,
  ): Promise<StudentLoginResponse> {
    return this.usersService.getSuggestedStudentLogin(dto);
  }

  @Post('students')
  @Roles('deputy', 'director', 'admin')
  async createStudent(@Body() dto: CreateStudentDto): Promise<ResponseUser> {
    return this.usersService.createStudent(dto);
  }

  @Post('adults')
  @Roles('deputy', 'director', 'admin')
  async createAdult(@Body() dto: CreateAdultDto): Promise<ResponseUser> {
    return this.usersService.createAdult(dto);
  }

  @Get('me')
  async me(@CurrentUser() user: JwtPayload): Promise<ResponseUser> {
    const profile = await this.usersService.getMe(user.sub, user.roles);

    if (profile === undefined) {
      throw new ReloginRequiredException();
    }

    return profile;
  }
}
