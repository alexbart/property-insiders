import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from './audit/audit.service';
import { ActorType } from './audit/audit.types';
import { getAvailableListing } from './public-listings';

type Tx = Prisma.TransactionClient;
const uuid = z.string().uuid();
const status = z.enum(['NEW', 'ASSIGNED', 'IN_PROGRESS', 'CLOSED']);
const optionalText = z.string().trim().max(1000).optional();
const contactInput = {
  name: z.string().trim().min(2).max(100),
  message: optionalText,
};
const submission = z.discriminatedUnion('channel', [
  z
    .object({
      ...contactInput,
      channel: z.literal('CALLBACK'),
      contact: z
        .string()
        .trim()
        .max(24)
        .regex(/^\+?[\d ()-]+$/)
        .transform((value) => value.replace(/[ ()-]/g, ''))
        .refine((value) => /^\+?\d{7,15}$/.test(value)),
      callbackWindow: z.string().trim().max(100).optional(),
    })
    .strict(),
  z
    .object({
      ...contactInput,
      channel: z.literal('EMAIL'),
      contact: z
        .string()
        .trim()
        .max(254)
        .email()
        .transform((value) => value.toLowerCase()),
    })
    .strict(),
]);
const listingQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    propertyId: z.string().cuid().optional(),
    assignmentId: uuid.optional(),
    status: status.optional(),
    kind: z.enum(['RENTAL', 'LAND', 'PROPERTY']).optional(),
    due: z.enum(['true']).optional(),
  })
  .strict();
const revision = z.number().int().min(0).max(2147483646);
const followUpAt = z.string().datetime({ offset: true }).nullable();
const transition = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('ASSIGN'), revision, assignmentId: uuid })
    .strict(),
  z
    .object({
      action: z.literal('CALLBACK'),
      revision,
      outcome: z.enum(['REACHED', 'NO_ANSWER', 'FOLLOW_UP_REQUESTED']),
      note: optionalText,
      followUpAt: followUpAt.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('EMAIL_RECORDED'),
      revision,
      outcome: z.enum(['STAFF_REPORTED_SENT', 'FOLLOW_UP_REQUESTED']),
      note: optionalText,
      followUpAt: followUpAt.optional(),
    })
    .strict(),
  z.object({ action: z.literal('FOLLOW_UP'), revision, followUpAt }).strict(),
  z
    .object({
      action: z.literal('CLOSE'),
      revision,
      outcome: z.enum([
        'RESOLVED',
        'CUSTOMER_DECLINED',
        'LISTING_UNAVAILABLE',
        'OTHER',
      ]),
      note: optionalText,
    })
    .strict(),
]);
const summary = {
  id: true,
  listingId: true,
  propertyId: true,
  listingTitle: true,
  listingKind: true,
  listingPrice: true,
  currency: true,
  channel: true,
  status: true,
  revision: true,
  assignmentId: true,
  followUpAt: true,
  createdAt: true,
  assignment: { select: { user: { select: { fullName: true, email: true } } } },
} satisfies Prisma.ListingEnquirySelect;
const detail = {
  ...summary,
  name: true,
  contact: true,
  callbackWindow: true,
  message: true,
  events: {
    orderBy: { revision: 'desc' },
    take: 50,
    select: {
      revision: true,
      action: true,
      outcome: true,
      note: true,
      createdAt: true,
    },
  },
} satisfies Prisma.ListingEnquirySelect;

const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function rateIdentity(req: Request) {
  const forwarded =
    process.env['VERCEL'] === '1'
      ? req.get('x-vercel-forwarded-for')
      : undefined;
  const ip = forwarded?.split(',')[0]?.trim();
  return ip && isIP(ip)
    ? ip
    : (req.ip ?? req.socket.remoteAddress ?? 'unknown');
}

export const publicEnquiries = Router();
publicEnquiries.post(
  '/:id/enquiries',
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = uuid.parse(req.params['id']);
    const key = uuid.parse(req.get('Idempotency-Key'));
    const body = submission.parse(req.body);
    const requestHash = digest(JSON.stringify(body));
    const rateId = rateIdentity(req);
    const now = new Date();
    const window = Math.floor(now.getTime() / 900000);
    const currentRateKey = digest('listing-enquiry:' + window + ':' + rateId);
    const previousRateKey = digest(
      'listing-enquiry:' + (window - 1) + ':' + rateId,
    );

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'listing-enquiry:' + rateId}, 0))`;
      await tx.$queryRaw`SELECT id FROM public_listings WHERE id = ${id} FOR UPDATE`;
      const listing = await getAvailableListing(id, tx);
      const prior = await tx.listingEnquiry.findUnique({
        where: { listingId_requestKey: { listingId: id, requestKey: key } },
        select: { id: true, requestHash: true },
      });
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictError(
            'This enquiry key was already used for different details.',
          );
        return { reference: prior.id, created: false };
      }
      const attempts = await tx.listingEnquiry.count({
        where: {
          rateKey: { in: [currentRateKey, previousRateKey] },
          createdAt: { gte: new Date(now.getTime() - 900000) },
        },
      });
      if (attempts >= 10)
        throw new AppError(
          'ENQUIRY_RATE_LIMIT',
          'Too many enquiries. Please try again later.',
          429,
        );
      const source = await tx.publicListing.findUniqueOrThrow({
        where: { id },
        select: { propertyId: true },
      });
      const row = await tx.listingEnquiry.create({
        data: {
          id: randomUUID(),
          listingId: id,
          propertyId: source.propertyId,
          listingTitle: listing.title,
          listingKind: listing.kind,
          listingPrice: listing.price,
          name: body.name,
          contact: body.contact,
          channel: body.channel,
          callbackWindow:
            body.channel === 'CALLBACK' ? body.callbackWindow || null : null,
          message: body.message || null,
          requestKey: key,
          requestHash,
          rateKey: currentRateKey,
          events: { create: { action: 'SUBMITTED', revision: 0 } },
        },
        select: { id: true },
      });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        actorType: ActorType.SYSTEM,
        entity: 'ListingEnquiry',
        entityId: row.id,
        action: 'LISTING_ENQUIRY_SUBMITTED',
        newValues: { listingId: id, channel: body.channel },
      });
      return { reference: row.id, created: true };
    });
    res
      .status(result.created ? 201 : 200)
      .json({ reference: result.reference });
  }),
);

export const staffEnquiries = Router();
staffEnquiries.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

function assignmentScope(
  now: Date,
): Prisma.PropertyManagementAssignmentWhereInput {
  return {
    staffRole: 'PROPERTY_MANAGER',
    capabilities: { has: 'LISTING_ENQUIRY' },
    revokedAt: null,
    startsAt: { lte: now },
    endsAt: { gt: now },
    user: { status: 'ACTIVE' },
  };
}
async function principal(tx: Tx, req: Request, lock: boolean) {
  const actor = req.user!;
  if (lock)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
    select: { id: true, maintenanceIdentityRevision: true },
  });
  if (!user) throw new ForbiddenError();
  const { roles, permissions } =
    await authorizationService.getUserPermissionsInTransaction(tx, actor.id);
  if (
    roles.includes(RoleName.ADMIN) &&
    permissions.includes(Permission.SYSTEM_ADMIN)
  ) {
    return {
      admin: true,
      user,
      where: {} satisfies Prisma.ListingEnquiryWhereInput,
    };
  }
  if (
    !roles.includes(RoleName.PROPERTY_MANAGER) ||
    !permissions.includes(Permission.PROPERTY_READ)
  ) {
    throw new ForbiddenError();
  }
  return {
    admin: false,
    user,
    where: {
      assignment: {
        ...assignmentScope(new Date()),
        userId: user.id,
        identityRevision: user.maintenanceIdentityRevision,
      },
    } satisfies Prisma.ListingEnquiryWhereInput,
  };
}
const missing = () => new NotFoundError('Listing enquiry');
async function findScoped(
  tx: Tx,
  id: string,
  actor: Awaited<ReturnType<typeof principal>>,
) {
  const row = await tx.listingEnquiry.findFirst({
    where: { id, ...actor.where },
    select: {
      ...detail,
      assignment: {
        select: {
          propertyId: true,
          user: { select: { fullName: true, email: true } },
        },
      },
    },
  });
  if (!row || (!actor.admin && row.propertyId !== row.assignment?.propertyId))
    throw missing();
  return row;
}
staffEnquiries.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listingQuery.parse(req.query);
    const result = await prisma.$transaction(async (tx) => {
      const actor = await principal(tx, req, false);
      const currentAssignments = actor.admin
        ? []
        : await tx.propertyManagementAssignment.findMany({
            where: {
              ...assignmentScope(new Date()),
              userId: actor.user.id,
              identityRevision: actor.user.maintenanceIdentityRevision,
            },
            select: { id: true, propertyId: true },
          });
      const assignedToProperty = actor.admin
        ? {}
        : {
            OR: currentAssignments.map(({ id, propertyId }) => ({
              assignmentId: id,
              propertyId,
            })),
          };
      const enquiries = await tx.listingEnquiry.findMany({
        where: {
          AND: [
            actor.where,
            assignedToProperty,
            {
              ...(query.propertyId ? { propertyId: query.propertyId } : {}),
              ...(query.assignmentId
                ? { assignmentId: query.assignmentId }
                : {}),
              ...(query.status ? { status: query.status } : {}),
              ...(query.kind ? { listingKind: query.kind } : {}),
            },
            ...(query.due
              ? [
                  {
                    followUpAt: { lte: new Date() },
                    status: { not: 'CLOSED' as const },
                  },
                ]
              : []),
          ],
        },
        select: summary,
        skip: (query.page - 1) * 25,
        take: 26,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return {
        enquiries: enquiries.slice(0, 25),
        hasMore: enquiries.length > 25,
      };
    });
    res.json(result);
  }),
);
staffEnquiries.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params['id']);
    res.json(
      await prisma.$transaction(async (tx) =>
        findScoped(tx, id, await principal(tx, req, false)),
      ),
    );
  }),
);
staffEnquiries.get(
  '/:id/eligible-assignments',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params['id']);
    const options = await prisma.$transaction(async (tx) => {
      const actor = await principal(tx, req, false);
      if (!actor.admin) throw missing();
      const row = await findScoped(tx, id, actor);
      const assignments = await tx.propertyManagementAssignment.findMany({
        where: { ...assignmentScope(new Date()), propertyId: row.propertyId },
        select: {
          id: true,
          identityRevision: true,
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              maintenanceIdentityRevision: true,
            },
          },
        },
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        take: 100,
      });
      return assignments
        .filter(
          (a) => a.identityRevision === a.user.maintenanceIdentityRevision,
        )
        .map(({ id, user }) => ({ id, label: user.fullName || user.email }));
    });
    res.json({ assignments: options });
  }),
);
staffEnquiries.post(
  '/:id/actions',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params['id']);
    const input = transition.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      let actor = await principal(tx, req, true);
      await findScoped(tx, id, actor);
      await tx.$queryRaw`SELECT id FROM listing_enquiries WHERE id = ${id} FOR UPDATE`;
      const row = await findScoped(tx, id, actor);
      const assignmentId =
        input.action === 'ASSIGN' ? input.assignmentId : row.assignmentId;
      if (assignmentId)
        await tx.$queryRaw`SELECT id FROM property_management_assignments WHERE id = ${assignmentId} FOR UPDATE`;
      actor = await principal(tx, req, false);
      await findScoped(tx, id, actor);
      if (row.revision !== input.revision || row.status === 'CLOSED')
        throw new ConflictError(
          'This enquiry changed. Reload before continuing.',
        );

      const data: Prisma.ListingEnquiryUncheckedUpdateInput = {
        revision: { increment: 1 },
      };
      if (input.action === 'ASSIGN') {
        if (!actor.admin) throw new ForbiddenError();
        const target = await tx.propertyManagementAssignment.findFirst({
          where: {
            id: input.assignmentId,
            propertyId: row.propertyId,
            ...assignmentScope(new Date()),
          },
          select: {
            identityRevision: true,
            user: { select: { id: true, maintenanceIdentityRevision: true } },
          },
        });
        if (
          !target ||
          target.identityRevision !== target.user.maintenanceIdentityRevision
        )
          throw missing();
        const grants =
          await authorizationService.getUserPermissionsInTransaction(
            tx,
            target.user.id,
          );
        if (
          !grants.roles.includes(RoleName.PROPERTY_MANAGER) ||
          !grants.permissions.includes(Permission.PROPERTY_READ)
        )
          throw missing();
        data.assignmentId = input.assignmentId;
        data.status = row.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ASSIGNED';
      } else if (input.action === 'CLOSE') {
        data.status = 'CLOSED';
        data.followUpAt = null;
      } else {
        if (
          (input.action === 'CALLBACK' && row.channel !== 'CALLBACK') ||
          (input.action === 'EMAIL_RECORDED' && row.channel !== 'EMAIL')
        ) {
          throw new ConflictError(
            'Use the contact method selected by the customer.',
          );
        }
        data.status = 'IN_PROGRESS';
        if (input.followUpAt !== undefined)
          data.followUpAt = input.followUpAt
            ? new Date(input.followUpAt)
            : null;
      }
      await tx.listingEnquiry.update({ where: { id }, data });
      await tx.listingEnquiryEvent.create({
        data: {
          enquiryId: id,
          revision: row.revision + 1,
          action: input.action,
          actorId: actor.user.id,
          outcome: 'outcome' in input ? input.outcome : null,
          note: 'note' in input ? input.note || null : null,
        },
      });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: actor.user.id,
        actorType: ActorType.USER,
        entity: 'ListingEnquiry',
        entityId: id,
        action: 'LISTING_ENQUIRY_' + input.action,
        newValues: {
          revision: row.revision + 1,
          status: data.status as string,
          ...(input.action === 'ASSIGN'
            ? { assignmentId: input.assignmentId }
            : {}),
        },
      });
      return findScoped(tx, id, actor);
    }, { timeout: 15_000 });
    res.json(result);
  }),
);
