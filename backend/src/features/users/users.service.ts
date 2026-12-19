import { type Role } from '@/infrastructure/db/schema/index.js';
import { Injectable } from '@nestjs/common';
import { type ResponseUser } from './interfaces/user-response.dto.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getMe(userId: string): Promise<ResponseUser | undefined> {
    return this.getActiveUserById(userId);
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
}
