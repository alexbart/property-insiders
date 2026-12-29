import { publicEnquiries, staffEnquiries } from './modules/listing-enquiries';
import { adminListings, publicListings } from './modules/public-listings';
import { depositDeductionRouter } from './modules/deposit-deduction-routes';
import { tenantNoticeRouter } from './modules/tenant-notice-routes';
import { operationalDashboardRouter } from './modules/operational-dashboard/operational-dashboard-router';
import { handoverRouter } from './modules/inspections/handover-router';
import { inspectionRouter } from './modules/inspections/inspection-router';
import { vendorRouter } from './modules/vendors/vendor-router';
import { workOrderRouter } from './modules/work-orders/work-order-router';
import { maintenanceRouter } from './modules/maintenance/maintenance-routes';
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
import { auditRouter } from './modules/audit/audit.router';
import { authRouter } from './modules/auth/auth-routes';
import { companySettingsRouter } from './modules/settings/company-settings-router';
import { userRouter } from './modules/users/user-routes';
import { roleRouter } from './modules/roles/role-routes';
import { tenantRouter } from './modules/tenants/tenant-routes';
import { leaseRouter, relatedLeaseRouter } from './modules/leases/lease-routes';
import { portfolioRouter } from './modules/portfolio/portfolio-routes';
import { financeRouter } from './modules/finance/finance-routes';
import { landlordGrantRouter } from './modules/landlord-grants/grant-routes';
import { attributionRouter } from './modules/finance/attribution-routes';
import { formerOwnerRouter } from './modules/finance/former-owner-disclosure';
import { landlordReportingRouter } from './modules/finance/landlord-reporting';
import { reportingRouter } from './modules/finance/reporting-routes';
import { arrearsRouter } from './modules/finance/arrears-routes';
import { rentCollectionsRouter } from './modules/finance/rent-collections-routes';
import { mpesaRouter } from './modules/finance/mpesa-routes';
import { darajaCallbackRouter, darajaEvidenceRouter } from './modules/finance/daraja-sandbox-routes';
import { allocationRouter } from './modules/finance/allocation-routes';
import { garbageFeeRouter } from './modules/finance/garbage-fee-routes';
import { billingRouter } from './modules/finance/billing-routes';
import { penaltyRouter } from './modules/finance/penalty-routes';
import { financialDocumentsRouter } from './modules/finance/financial-documents-routes';
import { landlordRouter } from './modules/landlords/landlord-routes';
import { propertyRouter } from './modules/properties/property-routes';
import { officerPropertyRouter, officerScopeAdminRouter } from './modules/officer-scope/scope-routes';
import { waterMeterRouter } from './modules/water-meters/water-meter-routes';
import { agreements, requireAgreementAcknowledgement } from './modules/agreements/agreement-routes';
import { approvalRouter } from './modules/approvals/approval-routes';
import { buildingRouter } from './modules/buildings/building-routes';
import { authSource, selfHosted } from './modules/auth/self-hosted';
import { bulkImportRouter } from './modules/bulk-import/import-routes';
import { unitRouter, buildingUnitRouter } from './modules/units/unit-routes';

export function createApp(): express.Application {
  const app = express();

  app.disable('x-powered-by');
  // Deployed local APIs only accept requests from the paired loopback proxy.
  if (process.env['PI_AUTH_TARGET'] && selfHosted()) {
    app.use((req, _res, next) => {
      authSource(req);
      next();
    });
  }

  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));

  app.use(cors({
    origin: env.CORS_ORIGIN ? [new URL(env.CORS_ORIGIN).origin] : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'Idempotency-Key'],
  }));

  app.use(compression());

  app.use(requestIdMiddleware);

  app.use((req, _res, next) => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    req.log = logger.child({ requestId: req.id });
    next();
  });

  app.use((_req, _res, next) => {
    next();
  });

  const prefixes = new Set(['/v1/api', '/api', env.API_PREFIX]);
  for (const prefix of prefixes) app.use(prefix, darajaCallbackRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const api = express.Router();
  api.use('/health', healthRouter);
  api.use(openApiRouter);
  api.use('/auth', authRouter);
  api.use('/agreements', agreements);
  api.use('/public/listings', publicEnquiries, publicListings);
  api.use(requireAgreementAcknowledgement);
  api.use('/admin/listings', adminListings);
  api.use('/operations/listing-enquiries', staffEnquiries);
  api.use('/audit-logs', auditRouter);
  api.use('/users', userRouter);
  api.use('/settings/company', companySettingsRouter);
  api.use('/roles', roleRouter);
  api.use('/landlords', landlordRouter);
  api.use('/officer/properties', officerPropertyRouter);
  api.use('/water-meters', waterMeterRouter);
  api.use('/approvals', approvalRouter);
  api.use('/admin/officer-scope', officerScopeAdminRouter);
  api.use('/properties', propertyRouter);
  api.use('/bulk-import', bulkImportRouter);
  api.use('/properties/:propertyId/buildings', buildingRouter);
  api.use('/properties/buildings', buildingRouter);
  api.use('/properties/:propertyId/units', unitRouter);
  api.use('/properties/units', unitRouter);
  api.use('/buildings/:buildingId/units', buildingUnitRouter);

  api.use(relatedLeaseRouter);
  api.use(maintenanceRouter);
  api.use(tenantNoticeRouter);
  api.use(depositDeductionRouter);
  api.use(operationalDashboardRouter);
  api.use(inspectionRouter);
  api.use(handoverRouter);
  api.use(vendorRouter);
  api.use(workOrderRouter);
  api.use(portfolioRouter);
  api.use(arrearsRouter);
  api.use(rentCollectionsRouter);
  api.use(reportingRouter);
  api.use(landlordReportingRouter);
  api.use(formerOwnerRouter);
  api.use(attributionRouter);
  api.use(landlordGrantRouter);
  api.use(financeRouter);
  api.use(garbageFeeRouter);
  api.use(mpesaRouter);
  api.use(darajaEvidenceRouter);
  api.use(allocationRouter);
  api.use(billingRouter);
  api.use(penaltyRouter);
  api.use(financialDocumentsRouter);
  api.use('/tenants', tenantRouter);
  api.use('/leases', leaseRouter);

  for (const prefix of prefixes) {
    app.use(prefix, api);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

// Vercel's Express runtime looks for an exported application in app.ts.
const app = createApp();
export default app;
