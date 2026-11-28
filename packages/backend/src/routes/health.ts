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
    const dbConnected = await checkDatabaseConnection();
    const dbLatency = Date.now() - startTime;

    const checks: Record<string, { status: string; latency: string }> = {
      database: {
        status: dbConnected ? 'ok' : 'degraded',
        latency: `${dbLatency}ms`,
      },
    };

    const allHealthy = dbConnected;

    logger.info({ requestId, checks }, 'Readiness check');

    res.status(allHealthy ? 200 : 503).json({
      status: allHealthy ? 'ok' : 'degraded',
      checks,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    logger.error({ requestId, error }, 'Readiness check failed');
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