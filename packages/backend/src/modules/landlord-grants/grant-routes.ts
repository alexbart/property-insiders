import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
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
  grantFields,
  issueGrant,
  reviewGrantScope,
  stopGrant,
} from './grant-service';

const id = z.string().trim().min(1).max(64);
const reason = z.string().trim().min(5).max(500);
const scope = z.object({ landlordId: id, propertyId: id });
const input = scope
  .extend({
    userId: id,
    identityRevision: z.number().int().nonnegative(),
    episodeKey: z.string().regex(/^[a-f0-9]{64}$/),
    reportStart: z.string().date(),
    reportEnd: z.string().date(),
    fields: z
      .array(z.enum(grantFields))
      .min(1)
      .max(grantFields.length)
      .refine(
        (fields) => new Set(fields).size === fields.length,
        'Financial fields must be unique',
      ),
    dashboard: z.boolean(),
    statements: z.boolean(),
    export: z.boolean(),
    expiresAt: z.string().datetime({ offset: true }),
    reason,
    evidenceReference: z.string().trim().min(5).max(200),
    replacesId: id.optional(),
  })
  .strict();
async function staff(req: Request, ...permissions: Permission[]) {
  const access = await authorizationService.getUserPermissions(req.user!.id);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !permissions.every((p) => access.permissions.includes(p))
  )
    throw new ForbiddenError();
}
const actor = (req: Request) => ({ id: req.user!.id, requestId: req.id });
const root = '/admin/landlord-financial-grants';
const auth = asyncHandler(authenticate);
export const landlordGrantRouter = Router();
landlordGrantRouter.use(root, (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

landlordGrantRouter.get(
  root + '/review',
  auth,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.LANDLORD_GRANT_REVIEW);
    const filter = scope.parse(req.query);
    const property = await prisma.property.findUnique({
      where: { id: filter.propertyId },
      select: { id: true, name: true, reference: true },
    });
    if (!property) throw new NotFoundError('Property');
    const review = await reviewGrantScope(filter);
    if (!review.landlord) throw new NotFoundError('Landlord');
    res.json({ ...review, property });
  }),
);
landlordGrantRouter.get(
  root,
  auth,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.LANDLORD_GRANT_REVIEW);
    const filter = scope.parse(req.query);
    const rows = await prisma.landlordFinancialGrant.findMany({
      where: filter,
      take: 100,
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        userId: true,
        approvedById: true,
        reportStart: true,
        reportEnd: true,
        issuedAt: true,
        expiresAt: true,
        dashboard: true,
        statements: true,
        export: true,
        fields: true,
        policyVersion: true,
        replacesId: true,
        events: {
          select: { kind: true, recordedAt: true },
          orderBy: { recordedAt: 'asc' },
        },
      },
    });
    res.json({ rows });
  }),
);
landlordGrantRouter.get(
  root + '/:id/events',
  auth,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.LANDLORD_GRANT_AUDIT);
    const grantId = id.parse(req.params['id']);
    const grant = await prisma.landlordFinancialGrant.findUnique({
      where: { id: grantId },
      select: {
        evidenceReference: true,
        approvedById: true,
        episodeKey: true,
        identityRevision: true,
        events: { orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!grant) throw new NotFoundError('Financial grant');
    res.json(grant);
  }),
);
landlordGrantRouter.post(
  root,
  auth,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.LANDLORD_GRANT_CREATE);
    const grant = input.parse(req.body);
    if (
      (!grant.statements && !grant.dashboard) ||
      (grant.export && !grant.statements)
    )
      throw new ValidationError(
        'Choose a read action. Export also requires statement access',
      );
    res.status(201).json({ id: await issueGrant(grant, actor(req)) });
  }),
);
landlordGrantRouter.post(
  root + '/:id/decisions',
  auth,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.LANDLORD_GRANT_REVOKE);
    const decision = z
      .object({ kind: z.enum(['SUSPENDED', 'REVOKED']), reason })
      .strict()
      .parse(req.body);
    await stopGrant(
      id.parse(req.params['id']),
      decision.kind,
      decision.reason,
      actor(req),
    );
    res.status(204).end();
  }),
);
