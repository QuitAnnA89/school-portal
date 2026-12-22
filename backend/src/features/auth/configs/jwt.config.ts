import { type JwtModuleOptions } from '@nestjs/jwt';

export const ACCESS_TOKEN_TTL = '15m';
export function jwtConfig(): JwtModuleOptions {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET не задан в .env');
  }
  return { secret, signOptions: { expiresIn: ACCESS_TOKEN_TTL } };
}
