import argon2 from 'argon2';

export const PASSWORD_MAX_LENGTH = 64;
export const PASSWORD_MIN_LENGTH = 8;

export async function hashPassword(password: string): Promise<string> {
  return await argon2.hash(password);
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return await argon2.verify(passwordHash, password);
}
