import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import type { Request, Response, NextFunction } from 'express';
/// <reference path="../types/express.d.ts" />
import { v4 as uuidv4, validate as isUuid } from 'uuid';

const requestContext = new AsyncLocalStorage<{ requestId: string; ipAddress: string | null }>();

export function auditRequestIp(requestId: string): string | null {
  const context = requestContext.getStore();
  return context?.requestId === requestId ? context.ipAddress : null;
}

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const supplied = req.header('x-request-id');
  const requestId = supplied && isUuid(supplied) ? supplied : uuidv4();
  req.id = requestId;
  res.setHeader('X-Request-ID', requestId);
  // Vercel overwrites this header at its ingress. Direct connections use the socket.
  const address = (process.env['VERCEL'] === '1'
    ? req.get('x-forwarded-for')
    : req.socket.remoteAddress)?.trim();
  const ipAddress = address && isIP(address) ? address.replace(/^::ffff:(?=\d)/i, '') : null;
  requestContext.run({ requestId, ipAddress }, next);
}
