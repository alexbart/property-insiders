import { timingSafeEqual } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  advanceBillingRun,
  billingRunSummary,
  createBillingRun,
  previewBilling,
} from './rent-billing';

const id = z.string().trim().min(1).max(64);
const month = z.string().regex(/^[2-9]\d{3}-(0[1-9]|1[0-2])$/);
const selection = z.object({
  month,
  propertyId: id.optional(),
  buildingId: id.optional(),
  leaseIds: z.array(id).min(1).max(200).optional(),
  recoveryReason: z.string().trim().min(10).max(300).optional(),
});
const confirmation = selection.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  verifiedTerms: z.literal(true),
});
const paging = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  month: month.optional(),
});

async function authorise(req: Request, permission: Permission) {
  const userId = req.user!.id;
  const roles = await authorizationService.getUserPermissions(userId);
  if (
    !roles.roles.includes(RoleName.ADMIN) ||
    !roles.permissions.includes(permission)
  )
    throw new ForbiddenError(
      'Billing requires explicit administrator permission',
    );
  return { id: userId, requestId: req.id };
}

export const billingRouter = Router();
const login = asyncHandler(authenticate);
billingRouter.post(
  '/finance/billing/preview',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, Permission.BILLING_PREVIEW);
    res.json(await previewBilling(selection.parse(req.body)));
  }),
);

function generate(single: boolean) {
  return asyncHandler(async (req, res) => {
    const actor = await authorise(
      req,
      single ? Permission.BILLING_GENERATE : Permission.BILLING_BULK_GENERATE,
    );
    const confirmed = confirmation.parse(req.body);
    const input = selection.parse(confirmed);
    if (single) input.leaseIds = [id.parse(req.params['id'])];
    const key = z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,128}$/)
      .parse(req.header('idempotency-key'));
    const run = await createBillingRun(
      input,
      actor,
      key,
      confirmed.fingerprint,
    );
    const result = await advanceBillingRun(run.id, actor);
    res.status(result.completedAt ? 200 : 202).json(result);
  });
}
billingRouter.post('/finance/billing/generate', login, generate(false));
billingRouter.post('/leases/:id/rent-charges/generate', login, generate(true));

billingRouter.get(
  '/finance/billing/runs',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, Permission.BILLING_READ);
    const q = paging.parse(req.query);
    const where = q.month ? { month: q.month } : {};
    const [runs, total] = await Promise.all([
      prisma.rentBillingRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        select: { id: true },
      }),
      prisma.rentBillingRun.count({ where }),
    ]);
    res.json({
      rows: await Promise.all(runs.map((run) => billingRunSummary(run.id))),
      total,
      page: q.page,
      limit: q.limit,
    });
  }),
);
billingRouter.get(
  '/finance/billing/runs/:id',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, Permission.BILLING_READ);
    res.json(await billingRunSummary(id.parse(req.params['id'])));
  }),
);
billingRouter.get(
  '/finance/billing/runs/:id/items',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, Permission.BILLING_READ);
    const runId = id.parse(req.params['id']);
    const q = paging.parse(req.query);
    if (
      !(await prisma.rentBillingRun.findUnique({
        where: { id: runId },
        select: { id: true },
      }))
    )
      throw new NotFoundError('Billing run');
    const where = { runId };
    const [rows, total] = await Promise.all([
      prisma.rentBillingRunItem.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { charge: { select: { id: true, reference: true } } },
      }),
      prisma.rentBillingRunItem.count({ where }),
    ]);
    res.json({ rows, total, page: q.page, limit: q.limit });
  }),
);
billingRouter.post(
  '/finance/billing/runs/:id/retry',
  login,
  asyncHandler(async (req, res) => {
    const actor = await authorise(req, Permission.BILLING_RETRY);
    const result = await advanceBillingRun(
      id.parse(req.params['id']),
      actor,
      true,
    );
    res.status(result.completedAt ? 200 : 202).json(result);
  }),
);

billingRouter.get(
  '/internal/rent-billing/tick',
  asyncHandler(async (req, res) => {
    if (process.env['RENT_BILLING_SCHEDULER_ENABLED'] !== 'true')
      throw new NotFoundError('Scheduler');
    const secret = process.env['CRON_SECRET'];
    const supplied = Buffer.from(req.header('authorization') ?? '');
    const expected = Buffer.from(`Bearer ${secret ?? ''}`);
    if (
      !secret ||
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    )
      throw new UnauthorizedError();
    const today = nairobiDate();
    const current = today.slice(0, 7);
    const start = month.safeParse(process.env['RENT_BILLING_FIRST_MONTH']);
    const property = id.safeParse(process.env['RENT_BILLING_PROPERTY_ID']);
    if (!start.success || !property.success || current < start.data)
      throw new NotFoundError('Approved scheduler scope');
    const actor = { id: null, requestId: req.id };
    const existing = await prisma.rentBillingRun.findFirst({
      where: { trigger: 'SCHEDULED', month: current },
    });
    if (!existing && !today.endsWith('-01')) {
      res.sendStatus(204);
      return;
    }
    const run =
      existing ??
      (await createBillingRun(
        { month: current, propertyId: property.data },
        actor,
        `scheduled:${current}:${property.data}`,
        null,
      ));
    if ((run.selection as { propertyId?: string }).propertyId !== property.data)
      throw new ForbiddenError('Run is outside approved scheduler scope');
    const result = await advanceBillingRun(run.id, actor, true);
    res.status(result.completedAt ? 200 : 202).json(result);
  }),
);
