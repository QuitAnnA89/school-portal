import { hashPassword } from '@/common/security/index.js';
import { validateEnrollment } from '@/features/class-students/utils/index.js';
import type { Role, User } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateAdultDto,
  CreateStudentDto,
  CreateUserDto,
  GetUsersQueryDto,
  GrantRoleDto,
  SuggestStudentLoginDto,
} from './dto/index.js';
import type {
  ResponseUser,
  StudentLoginResponse,
  UsersListResponse,
} from './interfaces/index.js';
import { UsersRepository } from './users.repository.js';
import { getStudentLoginBase } from './utils/index.js';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getUsers({
    search,
    role,
    page,
    limit,
  }: GetUsersQueryDto): Promise<UsersListResponse> {
    const { rows, total } = await this.usersRepository.findUsers(
      search,
      role,
      page,
      limit,
    );
    return {
      items: rows.map((row) => this.toResponse(row, row.roles)),
      total,
      page,
      limit,
    };
  }

  async getSuggestedStudentLogin({
    name,
    lastName,
  }: SuggestStudentLoginDto): Promise<StudentLoginResponse> {
    const base = getStudentLoginBase(name, lastName);
    if (base === null) {
      return { login: null };
    }

    const occupied = new Set(
      await this.usersRepository.findStudentLoginCandidates(base),
    );
    let login = base;
    for (let suffix = 2; occupied.has(login); suffix++) {
      login = `${base}${suffix}`;
    }

    return { login };
  }

  async createStudent(
    dto: CreateStudentDto,
    actorId: string,
  ): Promise<ResponseUser> {
    const user = await this.usersRepository.createStudentWithEnrollment(
      { ...(await this.prepareUserData(dto)), login: dto.login },
      { class_id: dto.classId, start_date: dto.startDate },
      actorId.toLowerCase(),
      validateEnrollment,
    );
    if (user === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    return this.toResponse(user, ['student']);
  }

  async createAdult(dto: CreateAdultDto): Promise<ResponseUser> {
    const roles = [dto.role];
    const user = await this.usersRepository.createWithRoles(
      { ...(await this.prepareUserData(dto)), email: dto.email },
      roles,
    );

    return this.toResponse(user, roles);
  }

  async grantRole(
    userId: string,
    { role }: GrantRoleDto,
    actorId: string,
  ): Promise<ResponseUser> {
    const granted = await this.usersRepository.grantRole(
      userId.toLowerCase(),
      actorId.toLowerCase(),
      role,
    );
    if (granted === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (granted === undefined) {
      throw new NotFoundException('Пользователь не найден');
    }
    if (granted === 'not-adult') {
      throw new BadRequestException('Роль можно добавить только взрослому');
    }
    if (granted === 'role-exists') {
      throw new ConflictException('У пользователя уже есть эта роль');
    }

    return this.toResponse(granted.user, granted.roles);
  }

  async getMe(
    userId: string,
    roles: Role[],
  ): Promise<ResponseUser | undefined> {
    const user = await this.usersRepository.findActiveProfileById(userId);
    if (user === undefined) {
      return undefined;
    }

    return this.toResponse(user, roles);
  }

  async getActiveUserById(userId: string): Promise<ResponseUser | undefined> {
    const user = await this.usersRepository.findActiveProfileById(userId);
    if (user === undefined) {
      return undefined;
    }

    const roles = await this.getActiveUserRoles(userId);
    if (roles === undefined) {
      return undefined;
    }

    return this.toResponse(user, roles);
  }

  async getActiveUserNameAndRoles(
    userId: string,
  ): Promise<
    | Pick<ResponseUser, 'id' | 'name' | 'lastName' | 'middleName' | 'roles'>
    | undefined
  > {
    const rows = await this.usersRepository.findActiveUserNameAndRoles(userId);
    const user = rows.at(0);
    if (user === undefined) {
      return undefined;
    }

    return {
      id: user.id,
      name: user.name,
      lastName: user.last_name,
      middleName: user.middle_name,
      roles: rows.map((row) => row.role),
    };
  }

  async getActiveUserRoles(userId: string): Promise<Role[] | undefined> {
    const roles = await this.usersRepository.findActiveUserRoles(userId);

    if (roles.length === 0) {
      return undefined;
    }
    return roles;
  }

  async getCredentialsByIdentifier(
    identifier: string,
  ): Promise<{ id: string; password_hash: string } | undefined> {
    const field = identifier.includes('@') ? 'email' : 'login';
    return this.usersRepository.findCredentialsByIdentifier(field, identifier);
  }

  private async prepareUserData({
    name,
    lastName,
    middleName,
    password,
  }: CreateUserDto) {
    return {
      name,
      last_name: lastName,
      middle_name: middleName,
      password_hash: await hashPassword(password),
    };
  }

  private toResponse(
    user: Pick<
      User,
      'id' | 'email' | 'login' | 'name' | 'middle_name' | 'last_name'
    >,
    roles: Role[],
  ): ResponseUser {
    return {
      id: user.id,
      email: user.email,
      login: user.login,
      name: user.name,
      middleName: user.middle_name,
      lastName: user.last_name,
      roles,
    };
  }
}
