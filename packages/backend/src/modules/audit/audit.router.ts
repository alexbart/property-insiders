import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { NotFoundError } from '@middleware/error-handler';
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
        ipAddress: true, browserFamily: true, browserMajorVersion: true,
      },
    });
    const page = rows.slice(0, limit);
    res.set('Cache-Control', 'private, no-store').json({
      rows: page,
      nextCursor: rows.length > limit ? page.at(-1)?.id ?? null : null,
    });
  }),
);

export { router as auditRouter };