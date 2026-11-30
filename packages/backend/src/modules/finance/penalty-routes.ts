import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { transact } from './finance-posting';
import {
  penaltyPostingEnabled,
  penaltyRecord,
  postPenaltyAssessment,
  previewPenalty,
} from './penalty-engine';

const id = z.string().trim().min(1).max(64);
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const previewQuery = z
  .object({ accrualDate: z.string().date().optional() })
  .strict();
const confirmation = z
  .object({
    accrualDate: z.string().date(),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    confirmed: z.literal(true),
  })
  .strict();
const idempotencyKey = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const pageSize = 25;
const base = '/finance/penalties';
const login = asyncHandler(authenticate);
export const penaltyRouter = Router();

async function administrator(req: Request, permission: Permission) {
  const userId = req.user!.id;
  const access = await authorizationService.getUserPermissions(userId);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(permission)
  )
    throw new ForbiddenError(
      'Penalty management requires administrator permission',
    );
  return { id: userId, requestId: req.id };
}

penaltyRouter.use(base, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

penaltyRouter.get(
  base + '/charges',
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.PENALTY_PREVIEW);
    const { page, search } = pageQuery
      .extend({ search: z.string().trim().max(64).optional() })
      .parse(req.query);
    const rows = await prisma.rentCharge.findMany({
      where: {
        status: 'POSTED',
        postedAt: { not: null },
        ...(search
          ? {
              OR: [
                { reference: { contains: search, mode: 'insensitive' } },
                {
                  lease: {
                    reference: { contains: search, mode: 'insensitive' },
                  },
                },
                {
                  lease: {
                    tenant: {
                      reference: { contains: search, mode: 'insensitive' },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      select: {
        id: true,
        reference: true,
        dueDate: true,
        lease: {
          select: { reference: true, tenant: { select: { reference: true } } },
        },
      },
    });
    res.json({
      page,
      hasMore: rows.length > pageSize,
      postingEnabled: penaltyPostingEnabled(),
      rows: rows
        .slice(0, pageSize)
        .map((row) => ({
          ...row,
          dueDate: row.dueDate.toISOString().slice(0, 10),
        })),
    });
  }),
);

penaltyRouter.get(
  base + '/charges/:id/preview',
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.PENALTY_PREVIEW);
    const chargeId = id.parse(req.params['id']);
    const { accrualDate } = previewQuery.parse(req.query);
    const result = await transact((tx, clock) =>
      previewPenalty(tx, chargeId, accrualDate, clock.recordedAt),
    );
    res.json(result.preview);
  }),
);

penaltyRouter.get(
  base + '/charges/:id/history',
  login,
  asyncHandler(async (req, res) => {
    await administrator(req, Permission.PENALTY_READ);
    const rentChargeId = id.parse(req.params['id']);
    const { page } = pageQuery.parse(req.query);
    const charge = await prisma.rentCharge.findFirst({
      where: { id: rentChargeId, status: 'POSTED' },
      select: { id: true },
    });
    if (!charge) throw new NotFoundError('Posted rent charge');
    const entries = await prisma.penaltyEntry.findMany({
      where: { rentChargeId },
      orderBy: [{ accrualDate: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    res.json({
      page,
      hasMore: entries.length > pageSize,
      rows: entries.slice(0, pageSize).map((entry) => ({
        ...penaltyRecord(entry),
        calculation: entry.calculationSnapshot,
      })),
    });
  }),
);

penaltyRouter.post(
  base + '/charges/:id/assessments',
  login,
  asyncHandler(async (req, res) => {
    const actor = await administrator(req, Permission.PENALTY_POST);
    const result = await postPenaltyAssessment(
      id.parse(req.params['id']),
      confirmation.parse(req.body),
      idempotencyKey.parse(req.header('Idempotency-Key')),
      actor,
    );
    res.status(result.replayed ? 200 : 201).json(result);
  }),
);
