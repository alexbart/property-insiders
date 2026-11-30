import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
/// <reference path="./types/express.d.ts" />
import { env } from './config/env';
import { requestIdMiddleware } from './middleware/request-id';
import { logger } from './middleware/logger';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { healthRouter } from './routes/health';
import { openApiRouter } from './routes/openapi';
import { authRouter } from './modules/auth/auth-routes';
import { userRouter } from './modules/users/user-routes';
import { roleRouter } from './modules/roles/role-routes';
import { tenantRouter } from './modules/tenants/tenant-routes';
import { leaseRouter, relatedLeaseRouter } from './modules/leases/lease-routes';
import { portfolioRouter } from './modules/portfolio/portfolio-routes';
import { financeRouter } from './modules/finance/finance-routes';
import { arrearsRouter } from './modules/finance/arrears-routes';
import { mpesaRouter } from './modules/finance/mpesa-routes';
import { allocationRouter } from './modules/finance/allocation-routes';
import { billingRouter } from './modules/finance/billing-routes';
import { landlordRouter } from './modules/landlords/landlord-routes';
import { propertyRouter } from './modules/properties/property-routes';
import { buildingRouter } from './modules/buildings/building-routes';
import { unitRouter, buildingUnitRouter } from './modules/units/unit-routes';

export function createApp(): express.Application {
  const app = express();

  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));

  app.use(cors({
    origin: env.CORS_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
  }));

  app.use(compression());

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use(requestIdMiddleware);

  app.use((req, _res, next) => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    req.log = logger.child({ requestId: req.id });
    next();
  });

  app.use((_req, _res, next) => {
    next();
  });

  const apiPrefix = env.API_PREFIX;

  app.use(`${apiPrefix}/health`, healthRouter);
  app.use(`${apiPrefix}`, openApiRouter);
  app.use(`${apiPrefix}/auth`, authRouter);
  app.use(`${apiPrefix}/users`, userRouter);
  app.use(`${apiPrefix}/roles`, roleRouter);
  app.use(`${apiPrefix}/landlords`, landlordRouter);
  app.use(`${apiPrefix}/properties`, propertyRouter);
  app.use(`${apiPrefix}/properties/:propertyId/buildings`, buildingRouter);
  app.use(`${apiPrefix}/properties/buildings`, buildingRouter);
  app.use(`${apiPrefix}/properties/:propertyId/units`, unitRouter);
  app.use(`${apiPrefix}/properties/units`, unitRouter);
  app.use(`${apiPrefix}/buildings/:buildingId/units`, buildingUnitRouter);

  app.use(apiPrefix, relatedLeaseRouter);
  app.use(apiPrefix, portfolioRouter);
  app.use(apiPrefix, arrearsRouter);
  app.use(apiPrefix, financeRouter);
  app.use(apiPrefix, mpesaRouter);
  app.use(apiPrefix, allocationRouter);
  app.use(apiPrefix, billingRouter);
  app.use(`${apiPrefix}/tenants`, tenantRouter);
  app.use(`${apiPrefix}/leases`, leaseRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

// Vercel's Express runtime looks for an exported application in app.ts.
const app = createApp();
export default app;
