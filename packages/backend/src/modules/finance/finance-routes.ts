import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  financeRegister,
  financeSummary,
  type FinancialScope,
} from './finance-read';
import { moneyString } from './money';

const identifier = z.string().trim().min(1).max(64);
const filters = z.object({
  businessDate: z.string().date().optional(),
  recordedThrough: z.string().datetime({ offset: true }).optional(),
  leaseId: identifier.optional(),
});
const registerQuery = filters.extend({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  obligationId: identifier.optional(),
  search: z.string().trim().max(64).optional(),
  kind: z
    .enum([
      'RENT_CHARGE',
      'PENALTY',
      'ADJUSTMENT',
      'ALLOCATION',
      'ALLOCATION_REVERSAL',
      'PAYMENT',
      'PAYMENT_REVERSAL',
    ])
    .optional(),
});

async function context(
  req: Request,
  permission: Permission,
  query: z.infer<typeof filters>,
  leaseId = query.leaseId,
) {
  const userId = req.user!.id;
  const { roles, permissions } =
    await authorizationService.getUserPermissions(userId);
  const admin = roles.includes(RoleName.ADMIN);
  if (
    !permissions.includes(permission) ||
    (!admin && !roles.includes(RoleName.TENANT))
  ) {
    throw new ForbiddenError(
      'Financial access is outside your authorised scope',
    );
  }
  const scope: FinancialScope = admin ? {} : { tenantUserId: userId };
  if (leaseId) {
    const lease = await prisma.lease.findFirst({
      where: { id: leaseId, ...(admin ? {} : { tenant: { userId } }) },
      select: { id: true },
    });
    if (!lease) throw new NotFoundError('Lease');
    scope.leaseId = lease.id;
  }
  const now = new Date();
  const businessDate = query.businessDate ?? nairobiDate(now);
  const recordedThrough = query.recordedThrough
    ? new Date(query.recordedThrough)
    : now;
  if (businessDate > nairobiDate(now) || recordedThrough > now) {
    throw new ValidationError('Financial cutoffs cannot be in the future');
  }
  return { scope, cutoff: { businessDate, recordedThrough } };
}

export const financeRouter = Router();
const signedIn = asyncHandler(authenticate);
const summary = asyncHandler(async (req, res) => {
  const query = filters.parse(req.query);
  const leaseId =
    req.params['id'] === undefined
      ? query.leaseId
      : identifier.parse(req.params['id']);
  const { scope, cutoff } = await context(
    req,
    Permission.FINANCIAL_SUMMARY_READ,
    query,
    leaseId,
  );
  res.json(await financeSummary(scope, cutoff));
});

function register(view: 'ledger' | 'rent' | 'payments', detail = false) {
  return asyncHandler(async (req, res) => {
    const query = detail
      ? { ...filters.parse(req.query), page: 1, limit: 1 }
      : registerQuery.parse(req.query);
    const { scope, cutoff } = await context(
      req,
      Permission.FINANCIAL_LEDGER_READ,
      query,
    );
    const result = await financeRegister(
      scope,
      cutoff,
      query,
      view,
      detail ? identifier.parse(req.params['id']) : undefined,
    );
    if (detail && !result.rows.length)
      throw new NotFoundError('Financial record');
    const row = result.rows[0];
    if (detail && view === 'rent' && row) {
      const timing = {
        effectiveDate: { lte: new Date(cutoff.businessDate) },
        recordedAt: { lte: cutoff.recordedThrough },
      };
      const allocations = await prisma.paymentAllocation.findMany({
        where: { rentChargeId: row.id, ...timing },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        take: 25,
        select: {
          id: true,
          reference: true,
          allocatedAmountMinor: true,
          effectiveDate: true,
          reversal: {
            select: { reference: true, recordedAt: true, effectiveDate: true },
          },
        },
      });
      res.json({
        ...row,
        relatedAllocations: allocations.map(
          ({ id, allocatedAmountMinor, effectiveDate, reversal, reference }) => ({
            id,
            reference,
            amount: moneyString(allocatedAmountMinor),
            effectiveDate: effectiveDate.toISOString().slice(0, 10),
            reversed:
              !!reversal &&
              reversal.recordedAt <= cutoff.recordedThrough &&
              reversal.effectiveDate <= new Date(cutoff.businessDate),
          }),
        ),
      });
      return;
    }
    res.json(detail ? row : result);
  });
}

financeRouter.get('/finance/summary', signedIn, summary);
financeRouter.get('/finance/ledger', signedIn, register('ledger'));
financeRouter.get('/finance/rent-charges', signedIn, register('rent'));
financeRouter.get(
  '/finance/rent-charges/:id',
  signedIn,
  register('rent', true),
);
financeRouter.get('/finance/payments', signedIn, register('payments'));
financeRouter.get(
  '/finance/payments/:id',
  signedIn,
  register('payments', true),
);
financeRouter.get('/leases/:id/financial-summary', signedIn, summary);
