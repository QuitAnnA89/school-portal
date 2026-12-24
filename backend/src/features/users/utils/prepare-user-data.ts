import { hashPassword } from '@/common/security/index.js';

export async function prepareUserData(
  {
    name,
    lastName,
    middleName,
  }: { name: string; lastName: string; middleName?: string | null },
  password: string,
) {
  return {
    name,
    last_name: lastName,
    middle_name: middleName,
    password_hash: await hashPassword(password),
  };
}
