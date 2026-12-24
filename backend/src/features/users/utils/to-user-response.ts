import type { Role, User } from '@/infrastructure/db/schema/index.js';
import type { ResponseUser } from '../interfaces/index.js';
import { toUserNameResponse } from './to-user-name-response.js';

export function toUserResponse(
  user: Pick<
    User,
    'id' | 'email' | 'login' | 'name' | 'middle_name' | 'last_name'
  >,
  roles: Role[],
): ResponseUser {
  return {
    ...toUserNameResponse(user),
    email: user.email,
    login: user.login,
    roles,
  };
}
