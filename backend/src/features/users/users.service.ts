import { ReloginRequiredException } from '@/common/exceptions/relogin-required.exception.js';
import { type Role } from '@/infrastructure/db/schema/index.js';
import { Injectable } from '@nestjs/common';
import { type ResponseUser } from './interfaces/user-response.dto.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getMe(userId: string): Promise<ResponseUser> {
    const user = await this.usersRepository.findUserById(userId);

    if (user === undefined || user.deleted_at !== null) {
      throw new ReloginRequiredException();
    }
    const roles = await this.usersRepository.findRolesByUserId(userId);
    return {
      id: user.id,
      email: user.email,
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
  async getCredentialsByEmail(
    email: string,
  ): Promise<{ id: string; password_hash: string } | undefined> {
    return await this.usersRepository.findCredentialsByEmail(email);
  }
}
