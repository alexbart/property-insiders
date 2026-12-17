import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { NotFoundError } from '@middleware/error-handler';
import { auditActorDetails, auditActorSelect, readAuditActorSnapshot } from './audit.service';
import { Permission } from '@security/permissions';

const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().cuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  entity: z.string().trim().min(1).max(100).optional(),
  requestId: z.string().trim().min(1).max(128).optional(),
}).strict();

const router = Router();
router.get('/', asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.AUDIT_READ, Permission.AUDIT_LIST)),
  asyncHandler(async (req, res) => {
    const { cursor, limit, action, entity, requestId } = query.parse(req.query);
    const where = {
      ...(action ? { action } : {}),
      ...(entity ? { entity } : {}),
      ...(requestId ? { requestId } : {}),
    };
    const anchor = cursor ? await prisma.auditLog.findFirst({
      where: { ...where, id: cursor }, select: { id: true, createdAt: true },
    }) : null;
    if (cursor && !anchor) throw new NotFoundError('Audit cursor');

    const rows = await prisma.auditLog.findMany({
      where: {
        ...where,
        ...(anchor ? { OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: { id: true, createdAt: true, action: true, entity: true, entityId: true, actorType: true, userId: true, requestId: true,
        ipAddress: true, browserFamily: true, browserMajorVersion: true, metadata: true,
      },
    });
    const page = rows.slice(0, limit).map(({ metadata, ...event }) => ({
      event,
      snapshot: event.actorType === 'USER' ? readAuditActorSnapshot(metadata) : null,
    }));
    const legacyIds = [...new Set(page.flatMap(({ event, snapshot }) =>
      event.actorType === 'USER' && event.userId && !snapshot ? [event.userId] : []))];
    const profiles = legacyIds.length ? await prisma.user.findMany({
      where: { id: { in: legacyIds } }, select: auditActorSelect,
    }) : [];
    const legacyActors = new Map(profiles.map(profile => [profile.id, auditActorDetails(profile)]));
    res.set('Cache-Control', 'private, no-store').json({
      rows: page.map(({ event, snapshot }) => {
        const profile = event.actorType === 'USER' && event.userId ? legacyActors.get(event.userId) : undefined;
        const actor = snapshot ?? profile;
        return {
          ...event,
          actorName: actor?.name ?? null,
          actorRoles: actor?.roles ?? [],
          actorDetailsSource: snapshot ? 'EVENT' : profile ? 'CURRENT_PROFILE' : null,
        };
      }),
      nextCursor: rows.length > limit ? page.at(-1)?.event.id ?? null : null,
    });
  }),
);

export { router as auditRouter };