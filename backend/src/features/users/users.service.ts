import { validateEnrollment } from '@/features/class-students/utils/index.js';
import type { Role } from '@/infrastructure/db/schema/index.js';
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
import {
  getLoginIdentifierField,
  getStudentLoginBase,
  prepareUserData,
  toUserNameResponse,
  toUserResponse,
} from './utils/index.js';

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
      items: rows.map((row) => toUserResponse(row, row.roles)),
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
      { ...(await prepareUserData(dto, dto.password)), login: dto.login },
      { class_id: dto.classId, start_date: dto.startDate },
      actorId.toLowerCase(),
      validateEnrollment,
    );
    if (user === undefined) {
      throw new NotFoundException('Класс не найден');
    }

    return toUserResponse(user, ['student']);
  }

  async createAdult(
    dto: CreateAdultDto,
    actorId: string,
  ): Promise<ResponseUser> {
    const user = await this.usersRepository.createAdult(
      { ...(await prepareUserData(dto, dto.password)), email: dto.email },
      dto.role,
      actorId.toLowerCase(),
    );
    if (user === undefined) {
      throw new ForbiddenException('Forbidden resource');
    }
    return toUserResponse(user, [dto.role]);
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
    if (granted === 'rehire-required') {
      throw new ConflictException(
        'Для возвращения сотрудника оформите повторный приём',
      );
    }
    if (granted === 'role-exists') {
      throw new ConflictException('У пользователя уже есть эта роль');
    }

    return toUserResponse(granted.user, granted.roles);
  }

  async getMe(
    userId: string,
    roles: Role[],
  ): Promise<ResponseUser | undefined> {
    const user = await this.usersRepository.findActiveProfileById(userId);
    if (user === undefined) {
      return undefined;
    }

    return toUserResponse(user, roles);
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

    return toUserResponse(user, roles);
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
      ...toUserNameResponse(user),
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
    const field = getLoginIdentifierField(identifier);
    return this.usersRepository.findCredentialsByIdentifier(field, identifier);
  }
}
