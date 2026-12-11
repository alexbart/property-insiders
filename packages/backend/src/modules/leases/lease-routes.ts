import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission, authorizeRole } from '@middleware/authorize';
import { ForbiddenError } from '@middleware/error-handler';
import { Permission, RoleName } from '@security/permissions';
import { authorizationService } from '@security/authorization-service';
import { leaseDamageRouter } from './lease-damage-routes';
import * as schemas from './lease-schemas';
import * as leases from './lease-service';

const read = asyncHandler(authorizePermission(Permission.LEASE_READ));
const list = asyncHandler(authorizePermission(Permission.LEASE_LIST));
const admin = asyncHandler(authorizeRole(RoleName.ADMIN));
const signedIn = asyncHandler(authenticate);
const permission = (value: Permission) =>
  asyncHandler(authorizePermission(value));
const actor = (req: Request) => ({ id: req.user!.id, requestId: req.id });
const leaseId = (req: Request) => schemas.id.parse(req.params['id']);

async function scope(req: Request): Promise<leases.ReadScope> {
  const userId = req.user!.id;
  const { roles } = await authorizationService.getUserPermissions(userId);
  if (roles.includes(RoleName.ADMIN)) return { where: {}, staff: true };
  const date = new Date();
  const own = { tenant: { userId } };
  const owned = {
    unit: {
      property: {
        ownershipShares: {
          some: {
            landlord: { userId, status: 'ACTIVE' as const },
            startDate: { lte: date },
            OR: [{ endDate: null }, { endDate: { gte: date } }],
          },
        },
      },
    },
  };
  const allowed = [
    ...(roles.includes(RoleName.TENANT) ? [own] : []),
    ...(roles.includes(RoleName.LANDLORD) ? [owned] : []),
  ];
  if (!allowed.length)
    throw new ForbiddenError(
      'No authorised property or tenant scope is assigned'
    );
  return {
    where: { OR: allowed, status: { notIn: ['DRAFT', 'CANCELLED'] } },
    staff: false,
  };
}

export const leaseRouter = Router();
leaseRouter.use(signedIn);
leaseRouter.use('/:id/damage-reports', leaseDamageRouter);
leaseRouter.get(
  '/',
  list,
  asyncHandler(async (req, res) => {
    res.json(
      await leases.listLeases(schemas.list.parse(req.query), await scope(req))
    );
  })
);
leaseRouter.get(
  '/availability',
  admin,
  permission(Permission.LEASE_CREATE),
  asyncHandler(async (req, res) => {
    const params = schemas.availability.parse(req.query);
    res.json(
      await leases.unitAvailability(
        params.unitId,
        params.startDate,
        params.endDate ?? null,
        params.leaseId,
        params.previousLeaseId
      )
    );
  })
);
leaseRouter.get(
  '/legacy-occupied',
  admin,
  read,
  asyncHandler(async (_req, res) => {
    res.json({ units: await leases.legacyOccupied() });
  })
);
leaseRouter.post(
  '/process',
  admin,
  permission(Permission.LEASE_ACTIVATE),
  asyncHandler(async (req, res) => {
    res.json(await leases.processLifecycle(actor(req)));
  })
);
leaseRouter.get(
  '/:id',
  read,
  asyncHandler(async (req, res) => {
    res.json(await leases.scopedLease(leaseId(req), await scope(req)));
  })
);
leaseRouter.post(
  '/',
  admin,
  permission(Permission.LEASE_CREATE),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(await leases.saveDraft(schemas.draft.parse(req.body), actor(req)));
  })
);
leaseRouter.patch(
  '/:id',
  admin,
  permission(Permission.LEASE_UPDATE),
  asyncHandler(async (req, res) => {
    res.json(
      await leases.editDraft(
        leaseId(req),
        schemas.draftPatch.parse(req.body),
        actor(req)
      )
    );
  })
);
leaseRouter.post(
  '/:id/activate',
  admin,
  permission(Permission.LEASE_ACTIVATE),
  asyncHandler(async (req, res) => {
    res.json(await leases.activate(leaseId(req), actor(req)));
  })
);
leaseRouter.post(
  '/:id/terminate',
  admin,
  permission(Permission.LEASE_TERMINATE),
  asyncHandler(async (req, res) => {
    res.json(
      await leases.endLease(
        leaseId(req),
        'TERMINATED',
        actor(req),
        schemas.reason.parse(req.body).reason
      )
    );
  })
);
leaseRouter.post(
  '/:id/cancel',
  admin,
  permission(Permission.LEASE_CANCEL),
  asyncHandler(async (req, res) => {
    res.json(
      await leases.endLease(
        leaseId(req),
        'CANCELLED',
        actor(req),
        schemas.reason.parse(req.body).reason
      )
    );
  })
);
leaseRouter.post(
  '/:id/renew',
  admin,
  permission(Permission.LEASE_RENEW),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await leases.renew(
          leaseId(req),
          schemas.contract.parse(req.body),
          actor(req)
        )
      );
  })
);
leaseRouter.get(
  '/:id/audit',
  admin,
  permission(Permission.AUDIT_READ),
  asyncHandler(async (req, res) => {
    res.json({
      events: await leases.leaseAudit(leaseId(req), await scope(req)),
    });
  })
);
leaseRouter.get(
  '/:id/documents',
  admin,
  permission(Permission.LEASE_DOCUMENT_READ),
  asyncHandler(async (req, res) => {
    res.json({
      documents: await leases.documents(leaseId(req), await scope(req)),
    });
  })
);
leaseRouter.post(
  '/:id/documents',
  admin,
  permission(Permission.LEASE_DOCUMENT_MANAGE),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await leases.mutateDocument(
          leaseId(req),
          { data: schemas.documentMetadata.parse(req.body) },
          actor(req)
        )
      );
  })
);
leaseRouter.delete(
  '/:id/documents/:documentId',
  admin,
  permission(Permission.LEASE_DOCUMENT_MANAGE),
  asyncHandler(async (req, res) => {
    await leases.mutateDocument(
      leaseId(req),
      { documentId: schemas.id.parse(req.params['documentId']) },
      actor(req)
    );
    res.status(204).send();
  })
);

export const relatedLeaseRouter = Router();
for (const [path, key] of [
  ['tenants', 'tenantId'],
  ['units', 'unitId'],
  ['properties', 'propertyId'],
] as const) {
  relatedLeaseRouter.get(
    `/${path}/:id/leases`,
    signedIn,
    list,
    asyncHandler(async (req, res) => {
      res.json(
        await leases.listLeases(
          { ...schemas.list.parse(req.query), [key]: leaseId(req) },
          await scope(req)
        )
      );
    })
  );
}
relatedLeaseRouter.post(
  '/units/:id/lease-handover',
  signedIn,
  admin,
  permission(Permission.LEASE_TERMINATE),
  asyncHandler(async (req, res) => {
    const { step } = z
      .object({ step: z.enum(['vacated', 'ready']) })
      .parse(req.body);
    res.json(await leases.handover(leaseId(req), step, actor(req)));
  })
);
