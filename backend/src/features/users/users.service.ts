import type { Role, User } from '@/infrastructure/db/schema/index.js';
import { Injectable } from '@nestjs/common';
import type { ResponseUser } from './interfaces/index.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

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
