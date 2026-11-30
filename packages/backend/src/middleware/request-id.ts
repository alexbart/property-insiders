import type { Request, Response, NextFunction } from 'express';
/// <reference path="../types/express.d.ts" />
import { v4 as uuidv4, validate as isUuid } from 'uuid';

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const supplied = req.header('x-request-id');
  const requestId = supplied && isUuid(supplied) ? supplied : uuidv4();
  req.id = requestId;
  res.setHeader('X-Request-ID', requestId);
  next();
}
