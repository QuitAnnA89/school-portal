import { hashPassword } from '@/common/security/index.js';
import { BadRequestException } from '@nestjs/common';
import type { NewAdultUserDto } from '../dto/index.js';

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
    password_is_temporary: true,
  };
}

export async function prepareNewAdult(
  user: NewAdultUserDto | undefined,
  password: string | undefined,
) {
  if (user === undefined) {
    if (password !== undefined) {
      throw new BadRequestException(
        'Пароль можно указать только для нового пользователя',
      );
    }
    return undefined;
  }
  if (password === undefined) {
    throw new BadRequestException('Укажите пароль нового пользователя');
  }
  return { ...(await prepareUserData(user, password)), email: user.email };
}
