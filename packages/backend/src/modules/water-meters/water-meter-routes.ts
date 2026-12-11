import { Router, type Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { authenticate } from '@middleware/authenticate';
import { asyncHandler } from '@middleware/async-handler';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { visibleProperties } from '../officer-scope/scope-routes';

const id = z.string().min(1).max(128);
const date = z.string().date().refine(value => value <= nairobiDate(), 'Choose a date on or before today in Nairobi');
const note = z.string().trim().min(1).max(500);
const quantity = z.string().regex(/^\d{1,7}(?:\.\d{1,3})?$/, 'Enter a cumulative reading in m³ with up to three decimal places')
  .transform(value => Math.round(Number(value) * 1000)).pipe(z.number().int().min(0).max(2147483647));
const day = (value: string) => new Date(value + 'T00:00:00Z');
const dayLabel = (value: Date) => value.toISOString().slice(0, 10);

const meterHistory = {
  readings: {
    orderBy: { readingOn: 'asc' as const },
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
  const before = meter.readings.filter(row => row.id !== readingId && row.readingOn < date).at(-1);
  const after = meter.readings.find(row => row.id !== readingId && row.readingOn > date);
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

function history(meter: Meter) {
  const readings = meter.readings.map((reading, index) => {
    const previous = meter.readings[index - 1];
    const start = previous?.readingOn ?? meter.assignedOn;
    const priorLitres = previous ? acceptedLitres(previous) : meter.openingLitres;
    const value = acceptedLitres(reading);
    const pending = reading.corrections.some(item => !item.decision) || previous?.corrections.some(item => !item.decision);
    const gap = !adjacentMonth(start, reading.month) && (Boolean(previous) || dayLabel(start).slice(0, 7) !== reading.month);
    return {
      ...reading, effectiveLitres: value,
      preview: {
        from: dayLabel(start), to: dayLabel(reading.readingOn),
        usageLitres: pending || gap ? null : value - priorLitres,
        status: pending ? 'CORRECTION_PENDING' : gap ? 'MISSING_PERIOD_READING' : 'USAGE_ONLY',
      },
    };
  });
  return { ...meter, readings };
}

async function access(tx: Tx, req: Request, propertyId: string, write = false) {
  const userId = req.user!.id;
  if (write) {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR SHARE`;
  }
  const permissions = await authorizationService.getUserPermissionsInTransaction(tx, userId);
  const admin = permissions.roles.includes(RoleName.ADMIN) && permissions.permissions.includes(Permission.SYSTEM_ADMIN);
  const officer = permissions.roles.includes(RoleName.OPERATIONS_OFFICER) && permissions.permissions.includes(Permission.OFFICER_PROPERTY_READ);
  if (!admin && !officer) throw new ForbiddenError('Water meter access is restricted to administrators and scoped operations officers');
  const property = await tx.property.findFirst({
    where: { id: propertyId, ...(admin ? {} : { AND: [visibleProperties(userId, new Date())] }) },
    select: { id: true, name: true, reference: true },
  });
  if (!property) throw new NotFoundError('Property');
  return { property, admin, userId };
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

function audit(tx: Tx, req: Request, action: string, entityId: string, metadata: Record<string, unknown>) {
  return auditService.logInTransaction(tx, {
    requestId: req.id, userId: req.user!.id, actorType: ActorType.USER, entity: 'WaterMeter', entityId,
    action: 'WATER_METER_' + action, metadata,
  });
}

export const waterMeterRouter = Router();
waterMeterRouter.use((_req, res, next) => {
  if (process.env['WATER_METER_UAT_ENABLED'] !== 'true') return next(new NotFoundError('Water meters'));
  res.set('Cache-Control', 'private, no-store');
  return next();
});
waterMeterRouter.use(asyncHandler(authenticate));

waterMeterRouter.get(ROOT, asyncHandler(async (req, res) => {
  const { propertyId } = z.object({ propertyId: id }).parse(req.params);
  const { after } = z.object({ after: id.optional() }).strict().parse(req.query);
  const result = await prisma.$transaction(async tx => {
    const { admin, property, userId } = await access(tx, req, propertyId);
    const rows = await tx.unit.findMany({
      where: { propertyId, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: 51, select: { id: true, reference: true, name: true },
    });
    return { property, admin, userId, items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null };
  });
  res.json(result);
}));

waterMeterRouter.get(UNIT, asyncHandler(async (req, res) => {
  const propertyId = id.parse(req.params['propertyId']);
  const unitId = id.parse(req.params['unitId']);
  const result = await prisma.$transaction(async tx => {
    await access(tx, req, propertyId);
    const unit = await tx.unit.findFirst({ where: { id: unitId, propertyId }, select: { id: true } });
    if (!unit) throw new NotFoundError('Unit');
    const meters = await tx.waterMeter.findMany({ where: { unitId }, orderBy: { assignedOn: 'desc' }, include: meterHistory });
    return { meters: meters.map(history), billing: 'PREVIEW_ONLY' };
  }, { timeout: 15000 });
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
  const input = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), reason: note }).strict().parse(req.body);
  const correctionId = id.parse(req.params['correctionId']);
  const decision = await onUnit(req, async (tx, { admin, userId }, unitId) => {
    requireAdmin(admin);
    const meter = await existingMeter(tx, req, unitId);
    const reading = readingFor(req, meter);
    const proposal = reading.corrections.find(item => item.id === correctionId);
    if (!proposal) throw new NotFoundError('Water reading correction');
    if (proposal.proposedById === userId) throw new ForbiddenError('A different administrator must review this correction.');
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
