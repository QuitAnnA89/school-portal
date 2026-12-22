import { type CookieOptions } from 'express';

export const REFRESH_COOKIE_NAME = 'refresh_token';

export function refreshCookieOptions(maxAgeMs?: number): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/auth',
    ...(maxAgeMs === undefined ? {} : { maxAge: maxAgeMs }),
  };
}
