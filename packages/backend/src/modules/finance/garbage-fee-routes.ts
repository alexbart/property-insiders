import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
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
import { ActorType } from '@modules/audit/audit.types';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { garbageMonth, monthlyAmount, previewGarbageUnit } from './garbage-fee';

const router = Router();
const route = '/finance/garbage-fee';
const month = z.string().regex(/^[2-9]\d{3}-(0[1-9]|1[0-2])$/);
const id = z.string().min(1).max(64);
const login = asyncHandler(authenticate);
const selection = z.object({ propertyId: id, month }).strict();

async function authorise(req: Request, configure = false) {
  const { roles, permissions } = await authorizationService.getUserPermissions(
    req.user!.id,
  );
  if (
    !roles.includes(RoleName.ADMIN) ||
    !permissions.includes(Permission.BILLING_PREVIEW) ||
    (configure && !permissions.includes(Permission.PROPERTY_UPDATE))
  ) {
    throw new ForbiddenError(
      'Garbage fee preview requires administrator permission',
    );
  }
}

router.get(
  route + '/properties',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req);
    const properties = await prisma.property.findMany({
      where: { classification: 'RESIDENTIAL' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        reference: true,
        garbageFeeOptIn: { select: { startMonth: true } },
      },
    });
    res.set('Cache-Control', 'private, no-store').json({
      properties: properties.map(({ garbageFeeOptIn, ...property }) => ({
        ...property,
        garbageFeeStartMonth: garbageFeeOptIn?.startMonth ?? null,
      })),
    });
  }),
);

router.put(
  route + '/opt-in',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, true);
    const { propertyId, month: startMonth } = selection.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`;
      const property = await tx.property.findFirst({
        where: { id: propertyId, classification: 'RESIDENTIAL' },
        select: { garbageFeeOptIn: { select: { startMonth: true } } },
      });
      if (!property)
        throw new NotFoundError('Residential property', propertyId);
      if (property.garbageFeeOptIn?.startMonth === startMonth)
        return { startMonth };
      if (property.garbageFeeOptIn?.startMonth)
        throw new ConflictError('This property is already opted in');
      if (startMonth < nairobiDate().slice(0, 7))
        throw new ValidationError('Choose the current month or a future month');
      const update = await tx.garbageFeeOptIn.createMany({
        data: [{ propertyId, startMonth }],
        skipDuplicates: true,
      });
      if (!update.count) {
        const current = await tx.garbageFeeOptIn.findUnique({
          where: { propertyId },
        });
        if (current?.startMonth === startMonth) return { startMonth };
        throw new ConflictError(
          'Property opt-in changed; refresh and try again',
        );
      }
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        action: 'GARBAGE_FEE_PREVIEW_OPTED_IN',
        entity: 'Property',
        entityId: propertyId,
        newValues: { startMonth },
      });
      return { startMonth };
    });
    res.set('Cache-Control', 'private, no-store').json(result);
  }),
);

router.get(
  route + '/preview',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req);
    const { propertyId, month: selectedMonth } = selection.parse(req.query);
    const { first, next, monthDays } = garbageMonth(selectedMonth);
    const property = await prisma.property.findFirst({
      where: { id: propertyId, classification: 'RESIDENTIAL' },
      select: { garbageFeeOptIn: { select: { startMonth: true } } },
    });
    if (!property) throw new NotFoundError('Residential property', propertyId);
    if (
      !property.garbageFeeOptIn?.startMonth ||
      selectedMonth < property.garbageFeeOptIn?.startMonth
    ) {
      throw new ValidationError('The property has not opted in for this month');
    }

    const occupancy: Prisma.LeaseWhereInput = {
      status: { in: ['ACTIVE', 'EXPIRED', 'TERMINATED'] },
      startDate: { lt: next },
      OR: [
        { actualEndDate: { gte: first } },
        {
          actualEndDate: null,
          OR: [
            { endDate: null },
            { endDate: { gte: first } },
            { status: 'TERMINATED' },
          ],
        },
      ],
    };
    const units = await prisma.unit.findMany({
      where: {
        propertyId,
        OR: [{ createdAt: { lt: next } }, { leases: { some: occupancy } }],
      },
      orderBy: [{ reference: 'asc' }, { id: 'asc' }],
      take: 1001,
      select: { id: true, reference: true },
    });
    if (units.length > 1000)
      throw new ValidationError(
        'The selected property exceeds the 1,000-unit preview limit',
      );
    const leases = await prisma.lease.findMany({
      where: {
        unitId: { in: units.map((unit) => unit.id) },
        ...occupancy,
      },
      take: 5001,
      select: {
        unitId: true,
        reference: true,
        startDate: true,
        moveInDate: true,
        endDate: true,
        actualEndDate: true,
        status: true,
      },
    });
    if (leases.length > 5000)
      throw new ValidationError(
        'The selected property exceeds the 5,000-lease preview limit',
      );
    const byUnit = new Map<string, typeof leases>();
    for (const lease of leases) {
      const group = byUnit.get(lease.unitId) ?? [];
      group.push(lease);
      byUnit.set(lease.unitId, group);
    }
    const now = new Date();
    res.set('Cache-Control', 'private, no-store').json({
      month: selectedMonth,
      monthDays,
      monthlyAmount,
      calculatedAt: now.toISOString(),
      provisional: selectedMonth >= nairobiDate(now).slice(0, 7),
      rows: units.map((unit) => ({
        unitId: unit.id,
        unitReference: unit.reference,
        ...previewGarbageUnit(
          selectedMonth,
          (byUnit.get(unit.id) ?? []).map((lease) => ({
            reference: lease.reference,
            start: lease.moveInDate ?? lease.startDate,
            end: lease.actualEndDate ?? lease.endDate,
            invalid:
              (lease.status === 'TERMINATED' && !lease.actualEndDate) ||
              (lease.status === 'EXPIRED' &&
                !lease.actualEndDate &&
                !lease.endDate),
          })),
        ),
      })),
    });
  }),
);

export const garbageFeeRouter = router;
