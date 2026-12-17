import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import type { Request, Response, NextFunction } from 'express';
/// <reference path="../types/express.d.ts" />
import { v4 as uuidv4, validate as isUuid } from 'uuid';

type BrowserDetails = { browserFamily: string; browserMajorVersion: number };
type AuditRequestDetails = Partial<BrowserDetails> & { ipAddress: string | null };

const requestContext = new AsyncLocalStorage<{ requestId: string; details: AuditRequestDetails }>();

// Check distinguishing tokens before the compatibility tokens many browsers include.
const browserTokens: ReadonlyArray<readonly [string, RegExp]> = [
  ['Edge', /\b(?:Edg|EdgA|EdgiOS|Edge)\/(\d{1,4})\b/i],
  ['Opera', /\b(?:OPR|OPiOS)\/(\d{1,4})\b/i],
  ['Samsung Internet', /\bSamsungBrowser\/(\d{1,4})\b/i],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(\d{1,4})\b/i],
  ['Chrome', /\b(?:Chrome|CriOS|HeadlessChrome)\/(\d{1,4})\b/i],
  ['Chromium', /\bChromium\/(\d{1,4})\b/i],
  ['Safari', /\bVersion\/(\d{1,4})\b[^\r\n]*\bSafari\//i],
];

function browserDetails(userAgent: string | undefined): BrowserDetails | undefined {
  if (!userAgent || userAgent.length > 1024) return undefined;

  for (const [browserFamily, pattern] of browserTokens) {
    const major = pattern.exec(userAgent)?.[1];
    if (major) return { browserFamily, browserMajorVersion: Number(major) };
  }
  return undefined;
}

export function auditRequestDetails(requestId: string): AuditRequestDetails | undefined {
  const context = requestContext.getStore();
  return context?.requestId === requestId ? context.details : undefined;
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
  const peer = req.socket.remoteAddress;
  let clientAddress = peer;
  if (process.env['VERCEL'] === '1') {
    clientAddress = req.get('x-forwarded-for');
  } else if (process.env['AUDIT_TRUST_LOCAL_CADDY'] === '1' && peer === '127.0.0.1') {
    // Caddy overwrites this header with its direct peer's address.
    clientAddress = req.get('x-pi-caddy-client-ip') ?? peer;
  }
  const address = clientAddress?.trim();
  const ipAddress = address && isIP(address) ? address.replace(/^::ffff:(?=\d)/i, '') : null;
  const details = { ipAddress, ...browserDetails(req.get('user-agent')) };
  requestContext.run({ requestId, details }, next);
}
