import type { Request, Response } from 'express';
import { ForbiddenError, ValidationError } from '@middleware/error-handler';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { Permission } from '@security/permissions';
import { viewer, reportScope, type Viewer } from './portfolio-policy';
import {
  query,
  reports,
  type Query,
  type Report,
} from './portfolio-validation';
import {
  exportLimit,
  filterOptions,
  report,
  summary,
} from './portfolio-service';
import { csv } from './portfolio-export';

const permissions: Record<Report, Permission> = {
  properties: Permission.PORTFOLIO_READ,
  landlords: Permission.PORTFOLIO_READ,
  units: Permission.PORTFOLIO_READ,
  tenants: Permission.PORTFOLIO_READ,
  occupancy: Permission.PORTFOLIO_OCCUPANCY_READ,
  vacancies: Permission.PORTFOLIO_VACANCY_READ,
  'lease-expiries': Permission.PORTFOLIO_LEASE_EXPIRY_READ,
  'rental-projections': Permission.PORTFOLIO_RENTAL_PROJECTION_READ,
  'ownership-projections': Permission.PORTFOLIO_OWNERSHIP_PROJECTION_READ,
  'data-quality': Permission.PORTFOLIO_DATA_QUALITY_READ,
};

function requirePermission(actor: Viewer, permission: Permission) {
  if (!actor.permissions.includes(permission))
    throw new ForbiddenError('Missing report permission');
}
function filters(req: Request, actor: Viewer) {
  const q = query.parse(req.query);
  if (actor.role === 'LANDLORD' && q.landlordId)
    throw new ForbiddenError('Landlord filters require an administrator');
  return q;
}
async function audit(
  req: Request,
  action: string,
  kind: Report,
  rows?: number
) {
  await auditService.log({
    requestId: req.id,
    actorType: ActorType.USER,
    userId: req.user!.id,
    action,
    entity: 'PortfolioReport',
    metadata: { report: kind, ...(rows === undefined ? {} : { rows }) },
  });
}

async function tenancyData(actor: Viewer, q: Query) {
  if (actor.role !== 'TENANT')
    throw new ForbiddenError('Tenant self-service only');
  const now = new Date();
  const businessDate = nairobiDate(now);
  const date = new Date(businessDate);
  const where = {
    tenant: { userId: actor.userId },
    status: 'ACTIVE' as const,
    startDate: { lte: date },
    OR: [{ endDate: null }, { endDate: { gte: date } }],
  };
  const [items, total] = await prisma.$transaction([
    prisma.lease.findMany({
      where,
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: {
        id: true,
        reference: true,
        leaseType: true,
        status: true,
        startDate: true,
        endDate: true,
        monthlyRent: true,
        depositAmount: true,
        rentDueDay: true,
        unit: {
          select: {
            reference: true,
            powerMeterNumber: true,
            waterMeters: {
              where: { retiredOn: null, assignedOn: { lte: date } },
              select: { serial: true },
              take: 1,
            },
            property: { select: { name: true } },
            building: { select: { name: true } },
          },
        },
      },
    }),
    prisma.lease.count({ where }),
  ]);
  return {
    tenancies: items.map(({ unit: { waterMeters, ...unit }, ...item }) => ({
      ...item,
      unit: { ...unit, waterMeterNumber: waterMeters[0]?.serial ?? null },
      startDate: item.startDate.toISOString().slice(0, 10),
      endDate: item.endDate?.toISOString().slice(0, 10) ?? null,
      monthlyRent: item.monthlyRent.toFixed(2),
      depositAmount: item.depositAmount.toFixed(2),
    })),
    total,
    page: q.page,
    limit: q.limit,
    businessDate,
    generatedAt: now.toISOString(),
    managementContact: null,
  };
}

export async function dashboard(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  requirePermission(actor, Permission.DASHBOARD_READ);
  const q = filters(req, actor);
  if (actor.role === 'PROPERTY_MANAGER') {
    res.json({ role: actor.role, assignmentConfigured: false });
    return;
  }
  if (actor.role === 'TENANT') {
    res.json({ role: actor.role, ...(await tenancyData(actor, q)) });
    return;
  }
  const data = await summary(reportScope(actor, 'properties'), q);
  const recentActivity =
    actor.role === 'ADMIN' && actor.permissions.includes(Permission.AUDIT_READ)
      ? await prisma.auditLog.findMany({
          where: {
            entity: {
              in: [
                'Property',
                'Building',
                'Unit',
                'Lease',
                'Landlord',
                'Tenant',
              ],
            },
          },
          take: 8,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, action: true, entity: true, createdAt: true },
        })
      : [];
  res.json({ role: actor.role, ...data, recentActivity });
}

export async function myPortfolio(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  if (actor.role !== 'LANDLORD')
    throw new ForbiddenError('Landlord self-service only');
  requirePermission(actor, Permission.PORTFOLIO_READ);
  const q = filters(req, actor);
  const scope = reportScope(actor, 'properties');
  const [totals, properties, ownership] = await Promise.all([
    summary(scope, q),
    report('properties', scope, q),
    report('ownership-projections', scope, q),
  ]);
  res.json({ ...totals, properties, ownership });
}

export async function myTenancies(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  requirePermission(actor, Permission.DASHBOARD_READ);
  res.json(await tenancyData(actor, query.parse(req.query)));
}

export async function options(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  requirePermission(actor, Permission.PORTFOLIO_READ);
  res.json(
    await filterOptions(reportScope(actor, 'properties'), filters(req, actor))
  );
}

export async function readReport(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  const kind = reports.parse(req.params['reportType']);
  requirePermission(actor, permissions[kind]);
  const data = await report(
    kind,
    reportScope(actor, kind),
    filters(req, actor)
  );
  if (kind === 'data-quality')
    await audit(req, 'PORTFOLIO_DATA_QUALITY_VIEWED', kind);
  res.json(data);
}

export async function exportReport(req: Request, res: Response) {
  const actor = await viewer(req.user!.id);
  const kind = reports.parse(req.params['reportType']);
  requirePermission(actor, Permission.PORTFOLIO_EXPORT);
  requirePermission(actor, permissions[kind]);
  const data = await report(
    kind,
    reportScope(actor, kind),
    filters(req, actor),
    true
  );
  if (data.total > exportLimit)
    throw new ValidationError(
      'Report exceeds 5,000 rows. Narrow the filters and retry.'
    );
  await audit(req, 'PORTFOLIO_EXPORTED', kind, data.rows.length);
  res
    .attachment(`${kind}-${data.businessDate}.csv`)
    .type('text/csv')
    .send(csv(data.columns, data.rows));
}
