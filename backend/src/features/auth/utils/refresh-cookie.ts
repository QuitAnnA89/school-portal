import {
  REFRESH_COOKIE_NAME,
  refreshCookieOptions,
} from '@/features/auth/configs/cookie.config.js';
import { type Request, type Response } from 'express';

export function getRefreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies[REFRESH_COOKIE_NAME];
  return typeof value === 'string' ? value : undefined;
}

export function setRefreshCookie(
  res: Response,
  token: string,
  rememberMe: boolean,
  expiresAt: Date,
): void {
  const maxAgeMs = rememberMe
    ? Math.max(0, expiresAt.getTime() - Date.now())
    : undefined;
  res.cookie(REFRESH_COOKIE_NAME, token, refreshCookieOptions(maxAgeMs));
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
}
