import { ReloginRequiredException } from '@/common/exceptions/index.js';
import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import { CLASS_ENROLLMENT_ROLES } from '@/features/class-students/utils/index.js';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  CreateAdultDto,
  CreateStudentDto,
  GetUsersQueryDto,
  GrantRoleDto,
  SuggestStudentLoginDto,
} from './dto/index.js';
import type {
  ResponseUser,
  StudentLoginResponse,
  UsersListResponse,
} from './interfaces/index.js';
import { UsersService } from './users.service.js';
import { ROLE_GRANTORS } from './utils/index.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles('deputy', 'director', 'admin')
  async list(
    @StrictQuery(GetUsersQueryDto) dto: GetUsersQueryDto,
  ): Promise<UsersListResponse> {
    return this.usersService.getUsers(dto);
  }

  @Post('students/suggest-login')
  @HttpCode(HttpStatus.OK)
  @Roles('deputy', 'director', 'admin')
  async suggestStudentLogin(
    @StrictBody(SuggestStudentLoginDto) dto: SuggestStudentLoginDto,
  ): Promise<StudentLoginResponse> {
    return this.usersService.getSuggestedStudentLogin(dto);
  }

  @Post('students')
  @Roles(...CLASS_ENROLLMENT_ROLES)
  async createStudent(
    @StrictBody(CreateStudentDto) dto: CreateStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ResponseUser> {
    return this.usersService.createStudent(dto, user.sub);
  }

  @Post('adults')
  @Roles(...ROLE_GRANTORS)
  async createAdult(
    @StrictBody(CreateAdultDto) dto: CreateAdultDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ResponseUser> {
    return this.usersService.createAdult(dto, user.sub);
  }

  @Post(':userId/roles')
  @Roles(...ROLE_GRANTORS)
  async grantRole(
    @Param('userId', ParseUUIDPipe) userId: string,
    @StrictBody(GrantRoleDto) dto: GrantRoleDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ResponseUser> {
    return this.usersService.grantRole(userId, dto, user.sub);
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
