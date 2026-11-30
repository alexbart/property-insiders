import type { Request, Response } from 'express';
import { Router } from 'express';
/// <reference path="../types/express.d.ts" />
import { checkDatabaseConnection } from '../lib/prisma';
import { logger } from '../middleware/logger';

const router = Router();

router.get('/', (_req, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

router.get('/ready', async (req: Request, res: Response) => {
  const requestId: string = req.id;
  const startTime = Date.now();

  try {
    await checkDatabaseConnection();
    const dbLatency = Date.now() - startTime;

    const checks: Record<string, { status: string; latency: string }> = {
      database: {
        status: 'ok',
        latency: `${dbLatency}ms`,
      },
    };

    logger.info({ requestId, checks }, 'Readiness check');

    res.json({
      status: 'ok',
      checks,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    // Keep connection strings, credentials and database messages out of readiness logs.
    const cause = error as { errorCode?: unknown; code?: unknown; meta?: { code?: unknown } } | null;
    const candidates = [cause?.meta?.code, cause?.errorCode, cause?.code];
    const databaseCode = candidates.find((code): code is string =>
      typeof code === 'string' && /^(?:P[0-9]{4}|[0-9]{2}[0-9A-Z]{3})$/.test(code),
    ) ?? 'UNKNOWN';
    logger.error({ requestId, stage: 'database_connection', databaseCode }, 'Readiness check failed');
    res.status(503).json({
      status: 'degraded',
      checks: {
        database: { status: 'down', error: 'Connection failed' },
      },
      timestamp: new Date().toISOString(),
    });
  }
});

export { router as healthRouter };