import type { User } from '@/infrastructure/db/schema/index.js';
import type { UserNameResponse } from '../interfaces/index.js';

export function toUserNameResponse(
  user: Pick<User, 'id' | 'name' | 'last_name' | 'middle_name'>,
): UserNameResponse {
  return {
    id: user.id,
    name: user.name,
    lastName: user.last_name,
    middleName: user.middle_name,
  };
}
