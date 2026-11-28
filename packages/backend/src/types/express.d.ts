import type pino from 'pino';

declare global {
  namespace Express {
    interface Request {
      id: string;
      log: pino.Logger;
      user?: {
        id: string;
        email: string;
        supabaseId: string;
      };
    }
  }
}