import type { ResponseUser } from './user-response.dto.js';

export type UserNameResponse = Pick<
  ResponseUser,
  'id' | 'name' | 'lastName' | 'middleName'
>;
