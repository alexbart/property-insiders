import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { transact } from './finance-posting';
import { financialProjection } from './finance-read';
import { moneyString } from './money';
import { verifiedAttributionJoin } from './historical-attribution';

const root = '/finance/attribution';
const id = z.string().trim().min(1).max(64);
const evidence = z.object({
  priorReviewId: id.nullable(),
  evidenceReference: z.string().trim().min(5).max(200),
  reason: z.string().trim().min(5).max(500),
  periodStart: z.string().date(),
  periodEnd: z.string().date(),
});
const reviewInput = z.discriminatedUnion('decision', [
  evidence
    .extend({
      decision: z.literal('VERIFIED'),
      unitId: id,
      propertyId: id,
      buildingId: id.nullable(),
    })
    .strict(),
  evidence.extend({ decision: z.literal('DISPUTED') }).strict(),
]);
const login = asyncHandler(authenticate);
export const attributionRouter = Router();
attributionRouter.use(root, (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
function requireAdmin(
  access: Awaited<ReturnType<typeof authorizationService.getUserPermissions>>,
  ...permissions: Permission[]
) {
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !permissions.every((p) => access.permissions.includes(p))
  )
    throw new ForbiddenError();
}
async function staff(req: Request, permission: Permission) {
  requireAdmin(
    await authorizationService.getUserPermissions(req.user!.id),
    permission,
  );
}

attributionRouter.get(
  root + '/exceptions',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.FINANCIAL_ATTRIBUTION_READ);
    const input = z
      .object({
        recordedThrough: z.string().datetime({ offset: true }).optional(),
        businessDate: z.string().date().optional(),
        page: z.coerce.number().int().min(1).max(10000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(25),
      })
      .parse(req.query);
    const now = new Date();
    const recordedThrough = input.recordedThrough
      ? new Date(input.recordedThrough)
      : now;
    const businessDate = input.businessDate ?? nairobiDate(recordedThrough);
    if (recordedThrough > now || businessDate > nairobiDate(recordedThrough))
      throw new ValidationError('Invalid attribution cutoffs');
    const cutoff = { recordedThrough, businessDate };
    const [result] = await prisma.$queryRaw<
      Array<{
        rows: Array<{
          chargeId: string;
          reference: string;
          status: string;
          kind: string;
          signedOutstanding: string;
        }>;
        total: number;
        rentOutstanding: string;
        penaltyOutstanding: string;
      }>
    >(Prisma.sql`
    ${financialProjection({}, cutoff)},
    exceptions AS (
      SELECT c.id AS "chargeId", o.reference, o.kind, historical.status, o.outstanding::text AS "signedOutstanding"
      FROM obligation_balances o
      LEFT JOIN penalty n ON o.kind='PENALTY' AND n.id=o.id
      JOIN rent c ON c.id=CASE WHEN o.kind='RENT' THEN o.id ELSE n.rent_charge_id END
      ${verifiedAttributionJoin({ mode: 'VERIFIED_HISTORICAL', recordedThrough })}
      WHERE historical.property_id IS NULL
    )
    SELECT count(*)::int AS total,
      coalesce(sum("signedOutstanding"::numeric) FILTER (WHERE kind='RENT'), 0)::text AS "rentOutstanding",
      coalesce(sum("signedOutstanding"::numeric) FILTER (WHERE kind='PENALTY'), 0)::text AS "penaltyOutstanding",
      coalesce((SELECT jsonb_agg(p ORDER BY "chargeId",kind,reference) FROM (
        SELECT * FROM exceptions ORDER BY "chargeId",kind,reference LIMIT ${input.limit} OFFSET ${(input.page - 1) * input.limit}
      ) p),'[]') AS rows FROM exceptions
  `);
    res.json({
      ...cutoff,
      total: result!.total,
      page: input.page,
      limit: input.limit,
      currency: 'KES',
      rentOutstanding: moneyString(result!.rentOutstanding),
      penaltyOutstanding: moneyString(result!.penaltyOutstanding),
      rows: result!.rows.map((row) => ({
        ...row,
        signedOutstanding: moneyString(row.signedOutstanding),
      })),
    });
  }),
);

attributionRouter.get(
  root + '/charges/:id',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.FINANCIAL_ATTRIBUTION_READ);
    const charge = await prisma.rentCharge.findFirst({
      where: { id: id.parse(req.params['id']), status: 'POSTED' },
      select: {
        id: true,
        reference: true,
        billedUnitId: true,
        periodStart: true,
        periodEnd: true,
        attributionSnapshot: true,
        attributionReviews: {
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          take: 100,
        },
        lease: {
          select: {
            unit: { select: { id: true, propertyId: true, buildingId: true } },
          },
        },
      },
    });
    if (!charge) throw new NotFoundError('Posted rent charge');
    const billedUnit = charge.billedUnitId
      ? await prisma.unit.findUnique({
          where: { id: charge.billedUnitId },
          select: { id: true, propertyId: true, buildingId: true },
        })
      : null;
    const head = await prisma.rentAttributionReview.findFirst({
      where: { rentChargeId: charge.id, successor: null },
      select: { id: true },
    });
    res.json({ ...charge, billedUnit, latestReviewId: head?.id ?? null });
  }),
);

attributionRouter.post(
  root + '/charges/:id/reviews',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.FINANCIAL_ATTRIBUTION_REVIEW);
    const chargeId = id.parse(req.params['id']);
    const input = reviewInput.parse(req.body);
    const actorId = req.user!.id;
    const review = await transact(async (tx, clock) => {
      requireAdmin(
        await authorizationService.getUserPermissionsInTransaction(tx, actorId),
        Permission.FINANCIAL_ATTRIBUTION_REVIEW,
      );
      await tx.$queryRaw`SELECT id FROM rent_charges WHERE id=${chargeId} FOR UPDATE`;
      const charge = await tx.rentCharge.findFirst({
        where: { id: chargeId, status: 'POSTED' },
        select: { periodStart: true, periodEnd: true },
      });
      if (!charge) throw new NotFoundError('Posted rent charge');
      if (
        charge.periodStart.toISOString().slice(0, 10) !== input.periodStart ||
        charge.periodEnd.toISOString().slice(0, 10) !== input.periodEnd
      )
        throw new ValidationError('Evidence must cover the full billed period');
      const prior = await tx.rentAttributionReview.findFirst({
        where: { rentChargeId: chargeId, successor: null },
        select: { id: true },
      });
      if (input.priorReviewId !== (prior?.id ?? null))
        throw new ConflictError(
          'Attribution review changed. Reload the charge before recording a decision',
        );
      if (input.decision === 'VERIFIED') {
        const [property, unit, building] = await Promise.all([
          tx.property.findUnique({
            where: { id: input.propertyId },
            select: { id: true },
          }),
          tx.unit.findUnique({
            where: { id: input.unitId },
            select: { id: true },
          }),
          input.buildingId
            ? tx.building.findUnique({
                where: { id: input.buildingId },
                select: { id: true },
              })
            : null,
        ]);
        if (!property || !unit || (input.buildingId && !building))
          throw new ValidationError(
            'Historical property, unit and building must identify existing records',
          );
      }
      const entry = await tx.rentAttributionReview.create({
        data: {
          id: randomUUID(),
          rentChargeId: chargeId,
          actorId,
          recordedAt: clock.recordedAt,
          priorReviewId: input.priorReviewId,
          decision: input.decision,
          reason: input.reason,
          evidenceReference: input.evidenceReference,
          periodStart: charge.periodStart,
          periodEnd: charge.periodEnd,
          ...(input.decision === 'VERIFIED'
            ? {
                unitId: input.unitId,
                propertyId: input.propertyId,
                buildingId: input.buildingId,
              }
            : {}),
        },
      });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: actorId,
        action: 'RENT_ATTRIBUTION_REVIEW_RECORDED',
        entity: 'RentAttributionReview',
        entityId: entry.id,
        metadata: {
          rentChargeId: chargeId,
          decision: entry.decision,
          priorReviewId: entry.priorReviewId,
        },
      });
      return entry;
    });
    res.status(201).json(review);
  }),
);
