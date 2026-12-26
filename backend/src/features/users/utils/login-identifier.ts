import { Transform } from 'class-transformer';

export const STUDENT_LOGIN_PATTERN = /^[a-z0-9.]+$/;

export function getLoginIdentifierField(identifier: string) {
  return identifier.includes('@') ? 'email' : 'login';
}

export function NormalizeIdentifier() {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );
}
