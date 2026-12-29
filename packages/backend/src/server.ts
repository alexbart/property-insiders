import 'dotenv/config';
import app from './app';
import { env } from './config/env';
import { logger } from './middleware/logger';
import { disconnectPrisma } from './lib/prisma';

import { uatPasswordMode } from './modules/auth/uat-password';
import { startPasswordDelivery } from './modules/auth/mail-queue';
import { selfHosted } from './modules/auth/self-hosted';

let server: ReturnType<typeof app.listen> | null = null;

async function start(): Promise<void> {
  try {
    logger.info('Starting Property Insiders API server...');
    logger.info({ env: env.NODE_ENV, port: env.PORT }, 'Configuration loaded');

    const loopbackOnly = selfHosted() || uatPasswordMode() || process.env['AUDIT_TRUST_LOCAL_CADDY'] === '1';
    if (selfHosted() && process.env['PI_AUTH_TARGET'] === 'production') startPasswordDelivery();
    server = app.listen({ port: env.PORT, ...(loopbackOnly ? { host: '127.0.0.1' } : {}) }, () => {
      logger.info({ port: env.PORT, env: env.NODE_ENV }, `Server listening on port ${env.PORT}`);
    });

    server.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        logger.error({ port: env.PORT }, 'Port already in use');
      } else {
        logger.error({ error }, 'Server error');
      }
      process.exit(1);
    });
  } catch (error) {
    logger.fatal({ error }, 'Failed to start server');
    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutdown signal received');

  if (server) {
    server.close(async () => {
      logger.info('HTTP server closed');

      try {
        await disconnectPrisma();
        logger.info('Database disconnected');
      } catch (error) {
        logger.error({ error }, 'Error disconnecting database');
      }

      logger.info('Graceful shutdown complete');
      process.exit(0);
    });

    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
  } else {
    try {
      await disconnectPrisma();
    } catch {
      // Ignore
    }
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('uncaughtException', (error) => {
  logger.fatal({ error }, 'Uncaught exception');
  shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  logger.fatal({ reason }, 'Unhandled rejection');
  shutdown('unhandledRejection');
});

start();
