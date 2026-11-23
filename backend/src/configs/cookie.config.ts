import { type CookieOptions } from 'express';
import { REFRESH_TTL_MS } from './jwt.config.js';

export const REFRESH_COOKIE_NAME = 'refresh_token';

export function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/auth',
    maxAge: REFRESH_TTL_MS,
  };
}
