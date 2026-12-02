import { type JwtPayload } from '@/features/auth/interfaces/jwt-payload.js';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}
