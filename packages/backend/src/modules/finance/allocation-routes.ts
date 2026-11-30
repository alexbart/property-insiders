import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { moneyString, parseMoney } from './money';
import {
  postAllocationBatch,
  previewAllocation,
  suggestAllocations,
} from './rent-allocations';

const id = z.string().trim().min(1).max(64);
const plan = z
  .object({
    tenantId: id,
    items: z
      .array(
        z
          .object({
            rentChargeId: id,
            amount: z.string().max(16).transform(parseMoney),
          })
          .strict(),
      )
      .min(1)
      .max(25),
  })
  .strict();
const confirmation = plan.extend({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  confirmed: z.literal(true),
});
const pageNumber = z.coerce.number().int().min(1).max(100000).default(1);
const base = '/finance/payments/:id/allocations';
const login = asyncHandler(authenticate);
export const allocationRouter = Router();

async function administrator(req: Request, permission: Permission) {
  const id = req.user!.id;
  const access = await authorizationService.getUserPermissions(id);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(permission)
  )
    throw new ForbiddenError(
      'Allocation requires explicit administrator permission',
    );
  return { id, requestId: req.id };
}

allocationRouter.get(
  base + '/eligible-charges',
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.ALLOCATION_READ);
    const query = z
      .object({
        tenantId: id,
        page: pageNumber,
        search: z.string().trim().max(64).optional(),
      })
      .parse(req.query);
    res.json(
      await suggestAllocations(
        id.parse(req.params['id']),
        query.tenantId,
        query.page,
        query.search,
      ),
    );
  }),
);
allocationRouter.post(
  base + '/preview',
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.ALLOCATION_POST);
    const body = plan.parse(req.body);
    res.json(
      await previewAllocation(id.parse(req.params['id']), {
        tenantId: body.tenantId,
        items: body.items.map(({ rentChargeId, amount }) => ({
          rentChargeId,
          amountMinor: amount,
        })),
      }),
    );
  }),
);
allocationRouter.post(
  base,
  login,
  asyncHandler(async (req, res) => {
    const actor = await administrator(req, Permission.ALLOCATION_POST);
    const body = confirmation.parse(req.body);
    const key = z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,128}$/)
      .parse(req.header('idempotency-key'));
    const result = await postAllocationBatch(
      id.parse(req.params['id']),
      {
        tenantId: body.tenantId,
        items: body.items.map(({ rentChargeId, amount }) => ({
          rentChargeId,
          amountMinor: amount,
        })),
      },
      body.fingerprint,
      key,
      actor,
    );
    res.status(201).json(result);
  }),
);
allocationRouter.get(
  base,
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.ALLOCATION_READ);
    const paymentId = id.parse(req.params['id']);
    const page = pageNumber.parse(req.query['page']);
    if (
      !(await prisma.payment.findUnique({
        where: { id: paymentId },
        select: { id: true },
      }))
    )
      throw new NotFoundError('Payment');
    const rows = await prisma.paymentAllocation.findMany({
      where: { paymentId },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * 25,
      take: 26,
      select: {
        id: true,
        reference: true,
        rentChargeId: true,
        allocatedAmountMinor: true,
        effectiveDate: true,
        recordedAt: true,
        rentCharge: { select: { reference: true } },
        reversal: { select: { reference: true } },
      },
    });
    res.json({
      rows: rows
        .slice(0, 25)
        .map(({ allocatedAmountMinor, ...row }) => ({
          ...row,
          amount: moneyString(allocatedAmountMinor),
        })),
      page,
      hasNext: rows.length > 25,
    });
  }),
);
