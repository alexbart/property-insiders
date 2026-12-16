import { Router, type Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import sharp from 'sharp';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { authenticate } from '@middleware/authenticate';
import { asyncHandler } from '@middleware/async-handler';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { visibleProperties } from '../officer-scope/scope-routes';
import { caller, effective } from '../work-orders/work-order-router';
import { splitPreview } from './usage-preview';

const id = z.string().min(1).max(128);
const date = z.string().date().refine(value => value <= nairobiDate(), 'Choose a date on or before today in EAT');
const note = z.string().trim().min(1).max(500);
const quantity = z.string().regex(/^\d{1,7}(?:\.\d{1,3})?$/, 'Enter a cumulative reading in m³ with up to three decimal places')
  .transform(value => Math.round(Number(value) * 1000)).pipe(z.number().int().min(0).max(2147483647));
const day = (value: string) => new Date(value + 'T00:00:00Z');
const dayLabel = (value: Date) => value.toISOString().slice(0, 10);
const productionWaterMeters = () =>
  process.env['VITE_HOSTED_UAT'] !== 'true' &&
  (process.env['VERCEL_ENV'] === 'production' ||
    (process.env['NODE_ENV'] === 'production' && process.env['VERCEL_ENV'] !== 'preview'));

const metersEnabled = () => process.env[
  productionWaterMeters() ? 'WATER_METER_ENABLED' : 'WATER_METER_UAT_ENABLED'
] === 'true';

const reviewEnabled = () => metersEnabled() && process.env[
  productionWaterMeters() ? 'WATER_METER_REVIEW_ENABLED' : 'WATER_METER_REVIEW_UAT_ENABLED'
] === 'true';
const kind = z.enum(['MONTHLY', 'MOVE_IN', 'MOVE_OUT']);
const decisionInput = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), reason: note }).strict();
const person = { select: { fullName: true, email: true } } as const;
const submissionInfo = {
  id: true, readingOn: true, litres: true, kind: true, leaseId: true, note: true,
  decision: true, reviewReason: true, submittedById: true, submittedAt: true, reviewedAt: true,
  submittedBy: person, reviewedBy: person,
} satisfies Prisma.WaterReadingSubmissionSelect;
const leaseOptions = {
  id: true, reference: true, startDate: true, moveInDate: true, endDate: true, actualEndDate: true,
} satisfies Prisma.LeaseSelect;
const eligibleLease = { status: { in: ['SCHEDULED', 'ACTIVE', 'EXPIRED', 'TERMINATED'] } } satisfies Prisma.LeaseWhereInput;

const meterHistory = {
  readings: {
    orderBy: [{ readingOn: 'asc' as const }, { kind: 'asc' as const }, { id: 'asc' as const }],
    include: {
      recordedBy: { select: { fullName: true, email: true } },
      corrections: {
        orderBy: { proposedAt: 'desc' as const },
        include: {
          proposedBy: { select: { fullName: true, email: true } },
          decidedBy: { select: { fullName: true, email: true } },
        },
      },
    },
  },
} satisfies Prisma.WaterMeterInclude;
type Meter = Prisma.WaterMeterGetPayload<{ include: typeof meterHistory }>;
type Reading = Meter['readings'][number];
type Tx = Prisma.TransactionClient;
const ROOT = '/properties/:propertyId';
const UNIT = ROOT + '/units/:unitId';
const METER = UNIT + '/meters/:meterId';
const READING = METER + '/readings/:readingId';

function acceptedLitres(reading: Reading) {
  // Decisions for a reading are serialized, so the latest approved proposal is authoritative.
  return reading.corrections.find(item => item.decision === 'APPROVED')?.proposedLitres ?? reading.litres;
}

function validateBounds(meter: Meter, date: Date, litres: number, readingId?: string) {
  const before = meter.readings.filter(row => row.id !== readingId && row.readingOn <= date).at(-1);
  const after = meter.readings.find(row => row.id !== readingId && row.readingOn >= date);
  const lower = before ? acceptedLitres(before) : meter.openingLitres;
  const upper = after ? acceptedLitres(after) : meter.closingLitres;
  if (litres < lower || (upper !== null && litres > upper)) {
    throw new ConflictError('Reading must be between the previous and next accepted readings or the meter opening and closing values.');
  }
}

function adjacentMonth(previous: Date, next: string) {
  const following = new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth() + 1, 1));
  return dayLabel(following).slice(0, 7) === next;
}

function history(meter: Meter, options?: {
  leases: Parameters<typeof splitPreview>[3];
  rates: Parameters<typeof splitPreview>[5];
}) {
  const handovers = meter.readings.map(row => ({ kind: row.kind, leaseId: row.leaseId, on: dayLabel(row.readingOn) }));
  const pendingDates = new Set(meter.readings.filter(row => row.corrections.some(item => !item.decision)).map(row => row.readingOn.getTime()));
  const readings = meter.readings.map((reading, index) => {
    const previous = meter.readings[index - 1];
    const start = previous?.readingOn ?? meter.assignedOn;
    const priorLitres = previous ? acceptedLitres(previous) : meter.openingLitres;
    const value = acceptedLitres(reading);
    const pending = pendingDates.has(reading.readingOn.getTime()) || pendingDates.has(start.getTime());
    const gap = !adjacentMonth(start, reading.month)
      && ((options || !previous) ? dayLabel(start).slice(0, 7) !== reading.month : true);
    const usageLitres = pending || gap ? null : value - priorLitres;
    return {
      ...reading, effectiveLitres: value,
      preview: {
        from: dayLabel(start), to: dayLabel(reading.readingOn),
        usageLitres,
        status: pending ? 'CORRECTION_PENDING' : gap ? 'MISSING_PERIOD_READING' : 'USAGE_ONLY',
        ...(options && splitPreview(dayLabel(start), dayLabel(reading.readingOn), usageLitres, options.leases, handovers, options.rates)),
      },
    };
  });
  return { ...meter, readings };
}

async function propertyScope(tx: Tx, req: Request, propertyId?: string, write = false) {
  const permissions = await caller(tx, req, write);
  if (write) {
    await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR SHARE`;
  }
  const userId = permissions.id;
  const admin = permissions.roles.includes(RoleName.ADMIN) && permissions.permissions.includes(Permission.SYSTEM_ADMIN);
  const officer = permissions.roles.includes(RoleName.OPERATIONS_OFFICER) && permissions.permissions.includes(Permission.OFFICER_PROPERTY_READ);
  const worker = reviewEnabled() && permissions.roles.some(role => role === RoleName.CARETAKER || role === RoleName.PROPERTY_MANAGER)
    && permissions.permissions.includes(Permission.WORK_ORDER_READ);
  if (!admin && !officer && !worker) throw new ForbiddenError('Water meter access is restricted to assigned staff and administrators.');
  const assignment = { ...effective(permissions, new Date()), capabilities: { has: 'READ' as const } };
  if (write && worker && !admin) {
    const grants = await tx.propertyManagementAssignment.findMany({
      where: { ...assignment, ...(propertyId ? { propertyId } : {}) }, orderBy: { id: 'asc' }, select: { id: true },
    });
    if (grants.length) await tx.$queryRaw`SELECT id FROM property_management_assignments WHERE id IN (${Prisma.join(grants.map(grant => grant.id))}) ORDER BY id FOR SHARE`;
  }
  const scope: Prisma.PropertyWhereInput = admin ? {} : { OR: [
    ...(officer ? [visibleProperties(userId, new Date())] : []),
    ...(worker ? [{ operationsAssignments: { some: assignment } }] : []),
  ] };
  return { scope, admin, userId, manager: worker && permissions.roles.includes(RoleName.PROPERTY_MANAGER), assignment, officer };
}

async function access(tx: Tx, req: Request, propertyId: string, write = false) {
  const { scope, admin, userId, manager, assignment, officer } = await propertyScope(tx, req, propertyId, write);
  const property = await tx.property.findFirst({
    where: { id: propertyId, ...scope },
    select: { id: true, name: true, reference: true },
  });
  if (!property) throw new NotFoundError('Property');
  const canReview = admin || (manager && Boolean(await tx.propertyManagementAssignment.findFirst({
    where: { ...assignment, propertyId, staffRole: 'PROPERTY_MANAGER' }, select: { id: true },
  })));
  return { property, admin, userId, canReview, officer };
}

async function onUnit(req: Request, action: (tx: Tx, context: Awaited<ReturnType<typeof access>>, unitId: string) => Promise<unknown>) {
  const propertyId = id.parse(req.params['propertyId']);
  const unitId = id.parse(req.params['unitId']);
  return prisma.$transaction(async tx => {
    const context = await access(tx, req, propertyId, true);
    const unit = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM units WHERE id = ${unitId} AND property_id = ${propertyId} FOR UPDATE`;
    if (!unit.length) throw new NotFoundError('Unit');
    return action(tx, context, unitId);
  }, { timeout: 15000 });
}

async function existingMeter(tx: Tx, req: Request, unitId: string) {
  const meter = await tx.waterMeter.findFirst({
    where: { id: id.parse(req.params['meterId']), unitId }, include: meterHistory,
  });
  if (!meter) throw new NotFoundError('Water meter');
  return meter;
}

function readingFor(req: Request, meter: Meter) {
  const key = id.parse(req.params['readingId']);
  const reading = meter.readings.find(row => row.id === key);
  if (!reading) throw new NotFoundError('Water reading');
  return reading;
}

function requireAdmin(admin: boolean) {
  if (!admin) throw new ForbiddenError('A water meter administrator is required');
}

function requireReviewFeature() {
  if (!reviewEnabled()) throw new NotFoundError('Water reading review');
}

function requireReviewer(canReview: boolean, userId: string, proposer: string) {
  if (!canReview || userId === proposer) throw new ForbiddenError('A different authorized reviewer must review this reading.');
}

async function validateSubmission(tx: Tx, meter: Meter, unitId: string, input: {
  date: Date; litres: number; kind: string; leaseId: string | null;
}) {
  const { date: on, kind: readingKind, leaseId } = input;
  if (on < meter.assignedOn || (meter.retiredOn && on > meter.retiredOn)) {
    throw new ValidationError('Reading date must be within the meter assignment.');
  }
  if (readingKind === 'MONTHLY') {
    if (meter.readings.some(row => row.kind === 'MONTHLY' && row.month === dayLabel(on).slice(0, 7))) {
      throw new ConflictError('This meter already has a reading for that month.');
    }
  } else {
    if (!leaseId) throw new ValidationError('Choose a lease for a handover reading.');
    await tx.$queryRaw`SELECT id FROM leases WHERE id = ${leaseId} AND unit_id = ${unitId} FOR SHARE`;
    const lease = await tx.lease.findFirst({
      where: { ...eligibleLease, id: leaseId, unitId }, select: leaseOptions,
    });
    if (!lease) throw new NotFoundError('Lease for this unit');
    const expected = readingKind === 'MOVE_IN' ? lease.moveInDate ?? lease.startDate : lease.actualEndDate ?? lease.endDate;
    if (!expected || dayLabel(on) !== dayLabel(expected)) {
      throw new ValidationError('Use the recorded lease start, move-in, end, or actual end date for this handover.');
    }
    const accepted = await tx.waterMeterReading.findFirst({ where: { leaseId, kind: readingKind }, select: { id: true } });
    if (accepted) throw new ConflictError('This lease already has an approved reading for this handover.');
  }
  validateBounds(meter, on, input.litres);
}

function audit(tx: Tx, req: Request, action: string, entityId: string, metadata: Record<string, unknown>) {
  return auditService.logInTransaction(tx, {
    requestId: req.id, userId: req.user!.id, actorType: ActorType.USER, entity: 'WaterMeter', entityId,
    action: 'WATER_METER_' + action, metadata,
  });
}

export const waterMeterRouter = Router();
waterMeterRouter.use((_req, res, next) => {
  if (!metersEnabled()) return next(new NotFoundError('Water meters'));
  res.set('Cache-Control', 'private, no-store');
  return next();
});
waterMeterRouter.use(asyncHandler(authenticate));

waterMeterRouter.get('/notifications', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const result = await prisma.$transaction(async tx => {
    const { scope, admin, manager, assignment, userId } = await propertyScope(tx, req);
    const select = {
      id: true, meter: { select: { unitId: true, unit: { select: { propertyId: true } } } },
    } satisfies Prisma.WaterReadingSubmissionSelect;
    const [pending, approved] = await Promise.all([
      admin || manager ? tx.waterReadingSubmission.findMany({
        where: {
          decision: null,
          submittedById: { not: userId },
          meter: { unit: { property: admin ? {} : {
            operationsAssignments: { some: { ...assignment, staffRole: 'PROPERTY_MANAGER' } },
          } } },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }], take: 10, select,
      }) : [],
      tx.waterReadingSubmission.findMany({
        where: {
          submittedById: userId, decision: 'APPROVED',
          reviewedAt: { gte: new Date(Date.now() - 7 * 86400000) },
          meter: { unit: { property: scope } },
        },
        orderBy: [{ reviewedAt: 'desc' }, { id: 'asc' }], take: 10, select,
      }),
    ]);
    const link = ({ id, meter }: typeof approved[number]) =>
      ({ id, propertyId: meter.unit.propertyId, unitId: meter.unitId });
    return { pending: pending.map(link), approved: approved.map(link) };
  }, { isolationLevel: 'RepeatableRead' });
  res.json(result);
}));

waterMeterRouter.get('/', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const { after } = z.object({ after: id.optional() }).strict().parse(req.query);
  const result = await prisma.$transaction(async tx => {
    const { scope } = await propertyScope(tx, req);
    const rows = await tx.property.findMany({
      where: { ...scope, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: 51,
      select: { id: true, name: true, reference: true },
    });
    return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null };
  });
  res.json(result);
}));

waterMeterRouter.get(ROOT, asyncHandler(async (req, res) => {
  const { propertyId } = z.object({ propertyId: id }).parse(req.params);
  const { after } = z.object({ after: id.optional() }).strict().parse(req.query);
  const result = await prisma.$transaction(async tx => {
    const { admin, property, userId, canReview, officer } = await access(tx, req, propertyId);
    const rows = await tx.unit.findMany({
      where: { propertyId, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: 51, select: { id: true, reference: true, name: true },
    });
    return { property, admin, userId, canReview, officer, review: reviewEnabled(), canCaptureDirect: !productionWaterMeters() && !reviewEnabled(), items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null };
  });
  res.json(result);
}));

waterMeterRouter.get(UNIT, asyncHandler(async (req, res) => {
  const propertyId = id.parse(req.params['propertyId']);
  const unitId = id.parse(req.params['unitId']);
  const result = await prisma.$transaction(async tx => {
    const context = await access(tx, req, propertyId);
    const unit = await tx.unit.findFirst({ where: { id: unitId, propertyId }, select: { id: true } });
    if (!unit) throw new NotFoundError('Unit');
    const meters = await tx.waterMeter.findMany({ where: { unitId }, orderBy: { assignedOn: 'desc' }, include: meterHistory });
    if (!reviewEnabled()) return { meters: meters.map(meter => history(meter)), billing: 'PREVIEW_ONLY' };
    const [leases, rates, submissions] = await Promise.all([
      tx.lease.findMany({ where: { unitId, ...eligibleLease }, select: leaseOptions, orderBy: { startDate: 'desc' } }),
      tx.waterTariff.findMany({
        where: { propertyId }, orderBy: { effectiveFrom: 'asc' },
        include: { changedBy: person },
      }),
      tx.waterReadingSubmission.findMany({
        where: { meter: { unitId }, ...(context.canReview ? {} : { submittedById: context.userId }) },
        select: { ...submissionInfo, meterId: true },
        orderBy: [{ decision: { sort: 'asc', nulls: 'first' } }, { submittedAt: 'desc' }], take: 100,
      }),
    ]);
    const periods = leases.map(lease => ({
      id: lease.id, start: dayLabel(lease.moveInDate ?? lease.startDate),
      end: lease.actualEndDate || lease.endDate ? dayLabel((lease.actualEndDate ?? lease.endDate)!) : null,
    }));
    return { meters: meters.map(meter => history(meter, { leases: periods, rates })), billing: 'PREVIEW_ONLY', leases, rates, submissions };
  }, { timeout: 15000 });
  res.json(result);
}));

waterMeterRouter.get('/landlord' + ROOT + '/units/:unitId?', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const { propertyId, unitId } = z.object({ propertyId: id, unitId: id.optional() }).parse(req.params);
  const { after } = z.object({ after: id.optional() }).strict().parse(req.query);
  const result = await prisma.$transaction(async tx => {
    const actor = await caller(tx, req);
    if (!actor.roles.includes(RoleName.LANDLORD)) throw new ForbiddenError();
    const today = day(nairobiDate());
    const ownership = await tx.ownershipShare.findFirst({
      where: {
        propertyId, landlord: { userId: actor.id, status: 'ACTIVE' },
        startDate: { lte: today },
        OR: [{ endDate: null }, { endDate: { gte: today } }],
      },
      orderBy: { startDate: 'asc' },
      select: { startDate: true },
    });
    if (!ownership) throw new NotFoundError('Property');
    if (!unitId) {
      const rows = await tx.unit.findMany({
        where: { propertyId, ...(after ? { id: { gt: after } } : {}) },
        orderBy: { id: 'asc' }, take: 51, select: { id: true, name: true, reference: true },
      });
      return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null };
    }
    const unit = await tx.unit.findFirst({ where: { id: unitId, propertyId }, select: { id: true } });
    if (!unit) throw new NotFoundError('Unit');
    const [meters, leases, rates] = await Promise.all([
      tx.waterMeter.findMany({ where: { unitId }, orderBy: { assignedOn: 'desc' }, include: meterHistory }),
      tx.lease.findMany({ where: { unitId, ...eligibleLease }, select: leaseOptions }),
      tx.waterTariff.findMany({ where: { propertyId }, orderBy: { effectiveFrom: 'asc' } }),
    ]);
    const periods = leases.map(lease => ({
      id: lease.id, start: dayLabel(lease.moveInDate ?? lease.startDate),
      end: lease.actualEndDate || lease.endDate ? dayLabel((lease.actualEndDate ?? lease.endDate)!) : null,
    }));
    const firstOwnedDay = dayLabel(ownership.startDate);
    return {
      billing: 'PREVIEW_ONLY',
      meters: meters.map(meter => ({
        id: meter.id, serial: meter.serial, retiredOn: meter.retiredOn,
        readings: history(meter, { leases: periods, rates }).readings
          .filter(reading => reading.readingOn >= ownership.startDate)
          .map(({ id, readingOn, effectiveLitres, kind, month, preview }) => ({
            id, readingOn, effectiveLitres, kind, month,
            preview: preview.from >= firstOwnedDay ? preview : null,
          })),
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  res.json(result);
}));

waterMeterRouter.post(UNIT + '/meters', asyncHandler(async (req, res) => {
  const input = z.object({
    serial: z.string().trim().min(1).max(80).transform(s => s.toUpperCase()),
    assignedOn: date, opening: quantity,
  }).strict().parse(req.body);
  try {
    const meter = await onUnit(req, async (tx, { admin }, unitId) => {
      requireAdmin(admin);
      const assignedOn = day(input.assignedOn);
      const overlapping = await tx.waterMeter.findFirst({
        where: { unitId, OR: [{ retiredOn: null }, { retiredOn: { gt: assignedOn } }] },
      });
      if (overlapping) throw new ConflictError('Retire the current meter and use a non-overlapping assignment date.');
      const created = await tx.waterMeter.create({ data: { unitId, serial: input.serial, assignedOn, openingLitres: input.opening } });
      await audit(tx, req, 'ASSIGNED', created.id, { unitId, serial: input.serial, assignedOn: input.assignedOn, openingLitres: input.opening });
      return created;
    });
    res.status(201).json(meter);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('The serial number or active unit assignment is already registered.');
    }
    throw error;
  }
}));

waterMeterRouter.post(METER + '/retire', asyncHandler(async (req, res) => {
  const input = z.object({ retiredOn: date, closing: quantity, reason: note }).strict().parse(req.body);
  const retired = await onUnit(req, async (tx, { admin }, unitId) => {
    requireAdmin(admin);
    const meter = await existingMeter(tx, req, unitId);
    const retiredOn = day(input.retiredOn);
    if (meter.retiredOn) throw new ConflictError('This meter is already retired.');
    if (reviewEnabled() && await tx.waterReadingSubmission.count({ where: { meterId: meter.id, decision: null } })) {
      throw new ConflictError('Review pending meter submissions before retiring this meter.');
    }
    const latest = meter.readings.at(-1);
    if (retiredOn < meter.assignedOn || (latest && retiredOn < latest.readingOn)) {
      throw new ValidationError('Retirement must be on or after the last accepted reading and the assignment date.');
    }
    if (input.closing < (latest ? acceptedLitres(latest) : meter.openingLitres)) {
      throw new ConflictError('Closing reading must be at least the last accepted reading.');
    }
    const updated = await tx.waterMeter.update({ where: { id: meter.id }, data: { retiredOn, closingLitres: input.closing } });
    await audit(tx, req, 'RETIRED', meter.id, { retiredOn: input.retiredOn, closingLitres: input.closing, reason: input.reason });
    return updated;
  });
  res.json(retired);
}));

waterMeterRouter.post(METER + '/readings', asyncHandler(async (req, res) => {
  if (productionWaterMeters() && !reviewEnabled()) throw new NotFoundError('Water reading review');
  if (reviewEnabled()) throw new ConflictError('Submit a photographed reading for review.');
  const input = z.object({ readingOn: date, reading: quantity, note: note.optional() }).strict().parse(req.body);
  const reading = await onUnit(req, async (tx, { userId }, unitId) => {
    const meter = await existingMeter(tx, req, unitId);
    const readingOn = day(input.readingOn);
    const month = input.readingOn.slice(0, 7);
    if (readingOn < meter.assignedOn || (meter.retiredOn && readingOn > meter.retiredOn)) {
      throw new ValidationError('Reading date must be within the meter assignment.');
    }
    if (meter.readings.some(row => row.month === month)) {
      throw new ConflictError('This meter already has a reading for that month. Propose a correction instead.');
    }
    validateBounds(meter, readingOn, input.reading);
    const row = await tx.waterMeterReading.create({ data: {
      meterId: meter.id, readingOn, month, litres: input.reading, recordedById: userId, note: input.note ?? null,
    } });
    await audit(tx, req, 'READING_RECORDED', meter.id, { readingId: row.id, readingOn: input.readingOn, litres: input.reading });
    return row;
  });
  res.status(201).json(reading);
}));

waterMeterRouter.post(METER + '/submissions', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const input = z.object({
    readingOn: date, reading: quantity, kind, leaseId: id.optional(), note: note.optional(),
    photo: z.string().min(4).max(900000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }).strict().parse(req.body);
  if ((input.kind === 'MONTHLY') === Boolean(input.leaseId)) {
    throw new ValidationError('Select a lease only for a move-in or move-out reading.');
  }
  try {
    const submission = await onUnit(req, async (tx, { userId }, unitId) => {
      const meter = await existingMeter(tx, req, unitId);
      const readingOn = day(input.readingOn);
      const leaseId = input.leaseId ?? null;
      await validateSubmission(tx, meter, unitId, { date: readingOn, litres: input.reading, kind: input.kind, leaseId });
      let photo: Buffer;
      try {
        const image = sharp(Buffer.from(input.photo, 'base64'), { limitInputPixels: 24000000 });
        const { format } = await image.metadata();
        if (!format || !['jpeg', 'png', 'webp'].includes(format)) throw new Error('Unsupported photo format');
        photo = await image.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
      } catch {
        throw new ValidationError('Choose a readable JPEG, PNG, or WebP meter photo.');
      }
      if (photo.length > 700000) throw new ValidationError('Choose a smaller meter photo.');
      const created = await tx.waterReadingSubmission.create({
        data: {
          meterId: meter.id, readingOn, kind: input.kind, litres: input.reading, leaseId,
          note: input.note ?? null, photo, submittedById: userId,
        }, select: submissionInfo,
      });
      await audit(tx, req, 'READING_SUBMITTED', meter.id, {
        submissionId: created.id, date: input.readingOn, kind: input.kind, leaseId, litres: input.reading,
      });
      return created;
    });
    res.status(201).json(submission);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('A reading is already awaiting review for that month or handover.');
    }
    throw error;
  }
}));

waterMeterRouter.get(METER + '/submissions/:submissionId/photo', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const { propertyId, unitId, meterId, submissionId } = z.object({ propertyId: id, unitId: id, meterId: id, submissionId: id }).parse(req.params);
  const photo = await prisma.$transaction(async tx => {
    const { canReview, userId } = await access(tx, req, propertyId);
    const row = await tx.waterReadingSubmission.findFirst({
      where: { id: submissionId, meterId, meter: { unitId, unit: { propertyId } }, ...(canReview ? {} : { submittedById: userId }) },
      select: { photo: true },
    });
    if (!row) throw new NotFoundError('Meter photo');
    return row.photo;
  });
  res.set('X-Content-Type-Options', 'nosniff').type('jpeg').send(photo);
}));

waterMeterRouter.post(METER + '/submissions/:submissionId/decision', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const input = decisionInput.parse(req.body);
  const key = id.parse(req.params['submissionId']);
  const result = await onUnit(req, async (tx, { canReview, userId }, unitId) => {
    const meter = await existingMeter(tx, req, unitId);
    const proposal = await tx.waterReadingSubmission.findFirst({
      where: { id: key, meterId: meter.id }, select: submissionInfo,
    });
    if (!proposal) throw new NotFoundError('Water reading submission');
    requireReviewer(canReview, userId, proposal.submittedById);
    if (proposal.decision) throw new ConflictError('This reading has already been reviewed.');
    let readingId: string | null = null;
    if (input.decision === 'APPROVED') {
      await validateSubmission(tx, meter, unitId, { ...proposal, date: proposal.readingOn });
      const reading = await tx.waterMeterReading.create({ data: {
        meterId: meter.id, readingOn: proposal.readingOn, month: dayLabel(proposal.readingOn).slice(0, 7),
        litres: proposal.litres, kind: proposal.kind, leaseId: proposal.leaseId, note: proposal.note,
        recordedById: proposal.submittedById, recordedAt: proposal.submittedAt,
      } });
      readingId = reading.id;
    }
    const reviewed = await tx.waterReadingSubmission.update({
      where: { id: key }, data: {
        decision: input.decision, reviewedById: userId, reviewedAt: new Date(), reviewReason: input.reason, readingId,
      }, select: submissionInfo,
    });
    await audit(tx, req, 'READING_' + input.decision, meter.id, { submissionId: key, readingId, reason: input.reason });
    return reviewed;
  });
  res.json(result);
}));

waterMeterRouter.post(ROOT + '/tariffs', asyncHandler(async (req, res) => {
  requireReviewFeature();
  const propertyId = id.parse(req.params['propertyId']);
  const input = z.object({
    effectiveFrom: z.string().date().refine(value => value > nairobiDate(), 'Choose a future effective date in EAT'),
    rate: z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/, 'Enter a KES rate with up to two decimal places')
      .transform(value => Math.round(Number(value) * 100)).pipe(z.number().int().min(0).max(1000000)),
    reason: note,
  }).strict().parse(req.body);
  const result = await prisma.$transaction(async tx => {
    await caller(tx, req, true);
    await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`;
    const { admin, userId } = await access(tx, req, propertyId);
    requireAdmin(admin);
    const effectiveFrom = day(input.effectiveFrom);
    const existing = await tx.waterTariff.findUnique({ where: { propertyId_effectiveFrom: { propertyId, effectiveFrom } } });
    if (existing) throw new ConflictError('A rate is already scheduled for that date.');
    const rate = await tx.waterTariff.create({
      data: { propertyId, effectiveFrom, minorPerM3: input.rate, reason: input.reason, changedById: userId },
    });
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId, actorType: ActorType.USER, entity: 'Property', entityId: propertyId,
      action: 'WATER_METER_RATE_SCHEDULED', metadata: { tariffId: rate.id, ...input },
    });
    return rate;
  });
  res.status(201).json(result);
}));

waterMeterRouter.post(READING + '/corrections', asyncHandler(async (req, res) => {
  const input = z.object({ reading: quantity, reason: note }).strict().parse(req.body);
  const proposal = await onUnit(req, async (tx, { userId }, unitId) => {
    const meter = await existingMeter(tx, req, unitId);
    const reading = readingFor(req, meter);
    const current = acceptedLitres(reading);
    if (input.reading === current) throw new ValidationError('The correction must change the accepted reading.');
    if (reading.corrections.some(item => !item.decision)) throw new ConflictError('Review the existing correction first.');
    validateBounds(meter, reading.readingOn, input.reading, reading.id);
    const row = await tx.waterReadingCorrection.create({
      data: { readingId: reading.id, previousLitres: current, proposedLitres: input.reading, reason: input.reason, proposedById: userId },
    });
    await audit(tx, req, 'CORRECTION_PROPOSED', meter.id, { readingId: reading.id, correctionId: row.id, previousLitres: current, proposedLitres: input.reading, reason: input.reason });
    return row;
  });
  res.status(201).json(proposal);
}));

waterMeterRouter.post(READING + '/corrections/:correctionId/decision', asyncHandler(async (req, res) => {
  const input = decisionInput.parse(req.body);
  const correctionId = id.parse(req.params['correctionId']);
  const decision = await onUnit(req, async (tx, { canReview, userId }, unitId) => {
    const meter = await existingMeter(tx, req, unitId);
    const reading = readingFor(req, meter);
    const proposal = reading.corrections.find(item => item.id === correctionId);
    if (!proposal) throw new NotFoundError('Water reading correction');
    requireReviewer(canReview, userId, proposal.proposedById);
    if (proposal.decision) throw new ConflictError('This correction has already been reviewed.');
    if (input.decision === 'APPROVED') {
      if (acceptedLitres(reading) !== proposal.previousLitres) throw new ConflictError('The accepted reading has changed since this correction was proposed.');
      validateBounds(meter, reading.readingOn, proposal.proposedLitres, reading.id);
    }
    const row = await tx.waterReadingCorrection.update({ where: { id: proposal.id }, data: {
      decision: input.decision, decidedById: userId, decidedAt: new Date(), decisionReason: input.reason,
    } });
    await audit(tx, req, 'CORRECTION_' + input.decision, meter.id, { readingId: reading.id, correctionId, decision: input.decision, reason: input.reason });
    return row;
  });
  res.json(decision);
}));
