import { type JwtPayload } from '@/features/auth/interfaces/index.js';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}
