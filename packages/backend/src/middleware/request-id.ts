import type { Request, Response, NextFunction } from 'express';
/// <reference path="../types/express.d.ts" />
import { v4 as uuidv4 } from 'uuid';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = req.headers['x-request-id'] as string || uuidv4();
  req.id = requestId;
  res.setHeader('X-Request-ID', requestId);
  next();
}