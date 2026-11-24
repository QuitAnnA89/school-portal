import { type JwtPayload } from '@/auth/interfaces/jwt-payload.js';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}
