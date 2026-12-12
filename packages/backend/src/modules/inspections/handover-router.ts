import { Router } from 'express';
import type { Prisma, InspectionHandoverVersion } from '@prisma/client';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { ConflictError, ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { Permission, RoleName } from '@security/permissions';
import { caller, can, effective, isAdmin } from '../work-orders/work-order-router';
import { documentHash, strokesInput, type Strokes } from '../agreements/signing-pdf';

const router = Router();
export const handoverRouter = router;
const notFound = () => new NotFoundError('Inspection handover');
const note = z.string().trim().min(3).max(1000);
const id = z.string().trim().min(1).max(128);
const kind = z.enum(['MOVE_IN', 'MOVE_OUT']);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const payment = z.object({
  amountMinor: z.number().int().positive().max(100_000_000),
  paidOn: z.string().date(),
  reference: note,
}).strict();
const goodwill = payment.extend({ payer: note, payee: note });
const result = z.object({ key: id, label: note, condition: z.string(), summary: z.string() });
const snapshotSchema = z.object({
  property: z.string(), unit: z.string(), lease: z.string(), tenant: z.string(),
  handoverOn: z.string(), inspectedOn: z.string(), templateVersion: z.number(),
  findings: z.array(result), moveIn: z.array(result).nullable(), moveInHash: hash.nullable(),
  correction: note.nullable(),
  deposit: payment.nullable(), goodwill: goodwill.nullable(),
});
type Snapshot = z.infer<typeof snapshotSchema>;
const preparation = z.object({
  leaseReference: id, inspectionId: z.string().uuid(), kind,
  deposit: payment.nullable(), goodwill: goodwill.nullable(),
  correction: note.optional(),
}).strict();
const decision = z.discriminatedUnion('action', [
  z.object({ action: z.literal('VERIFY_FUNDS') }).strict(),
  z.object({ action: z.literal('ISSUE') }).strict(),
  z.object({ action: z.literal('ACKNOWLEDGE'), hash, response: z.enum(['AGREE', 'CONCERN']),
    itemKeys: z.array(id).max(50).default([]), comment: note.optional() }).strict(),
  z.object({ action: z.literal('SIGN_TENANT'), hash, consent: z.literal(true), strokes: strokesInput }).strict(),
  z.object({ action: z.literal('SIGN_AGENCY'), hash, consent: z.literal(true), strokes: strokesInput }).strict(),
]);
type Tx = Prisma.TransactionClient;
type Actor = Awaited<ReturnType<typeof caller>>;
const admin = (actor: Actor) => isAdmin(actor) && can(actor, Permission.INSPECTION_REVIEW);
const finance = (actor: Actor) => actor.roles.includes(RoleName.FINANCE_OFFICER);
const agencyId = () => process.env['HANDOVER_UAT_AGENCY_USER_ID']?.trim();
const allowed = () => process.env['HANDOVER_UAT_ENABLED'] === 'true' && (
  process.env['VITE_HOSTED_UAT'] === 'true' ||
  (['development', 'test'].includes(process.env['NODE_ENV'] ?? '') && process.env['UAT_MODE'] === 'true' && !process.env['VERCEL'])
);
const txRun = <T>(fn: (tx: Tx) => Promise<T>) => prisma.$transaction(fn, {timeout: 15_000});

function amount(minor: number) { return 'KES ' + (minor / 100).toFixed(2); }
function plain(value: string) { return value.replace(/[^\x20-\x7e\xa0-\xff]/g, ' '); }

async function issuedPdf(s: Snapshot, row: InspectionHandoverVersion) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage([595, 842]);
  let y = 785;
  function line(value: string, size = 11) {
    const segments = [];
    let segment = '';
    for (const character of plain(value)) {
      if (font.widthOfTextAtSize(segment + character, size) > 499) {
        segments.push(segment);
        segment = '';
      }
      segment += character;
    }
    segments.push(segment);
    for (const text of segments) {
      if (y < 56) { page = pdf.addPage([595, 842]); y = 785; }
      page.drawText(text, { x: 48, y, size, font });
      y -= size + 7;
    }
  }
  line('Annex 1 - Premises handover (UAT)', 19);
  line(row.kind.replace('_', ' ') + ' | version ' + row.version + ' | lease ' + s.lease);
  line('Property / unit: ' + s.property + ' / ' + s.unit);
  line('Tenant: ' + s.tenant);
  line('Handover date: ' + s.handoverOn + ' | inspection: ' + s.inspectedOn + ' (EAT)');
  line('Checklist version: ' + s.templateVersion);
  for (const finding of s.findings) {
    line(finding.label + ' - ' + finding.condition.replace(/_/g, ' '));
    if (finding.summary) line(finding.summary);
    const before = s.moveIn?.find((item) => item.key === finding.key);
    if (before) line('At move-in: ' + before.condition.replace(/_/g, ' ') + ' ' + before.summary);
  }
  if (s.moveInHash) line('Prior signed move-in hash: ' + s.moveInHash);
  if (s.correction) line('Correction / resolution: ' + s.correction);
  line(s.deposit ? 'Deposit reference: ' + amount(s.deposit.amountMinor) + ' | ' + s.deposit.paidOn + ' | ' + s.deposit.reference : 'Deposit: unverified');
  line(s.goodwill ? 'Goodwill reference: ' + amount(s.goodwill.amountMinor) + ' | ' + s.goodwill.paidOn + ' | ' + s.goodwill.reference : 'Goodwill: not applicable');
  if (s.goodwill) line('Goodwill payer: ' + s.goodwill.payer + ' | payee: ' + s.goodwill.payee);
  line('Handover only. No payment or deduction is posted by this document.');
  return Buffer.from(await pdf.save());
}

async function signedPdf(source: Buffer, issuedHash: string, marks: Array<{
  label: string; name: string; at: Date; strokes: Strokes;
}>) {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('Annex 1 - Signed handover (UAT)', { x: 48, y: 785, size: 19, font });
  page.drawText('Issued PDF SHA-256: ' + issuedHash, { x: 48, y: 747, size: 10, font });
  for (const [index, mark] of marks.entries()) {
    const y = 590 - index * 210;
    page.drawText(plain(mark.label + ': ' + mark.name).slice(0, 92), { x: 48, y: y + 110, size: 12, font });
    page.drawRectangle({ x: 48, y, width: 390, height: 96, borderWidth: 1 });
    for (const stroke of mark.strokes) {
      for (let i = 1; i < stroke.length; i++) {
        const [x1, y1] = stroke[i - 1]!, [x2, y2] = stroke[i]!;
        page.drawLine({ start: { x: 54 + 378 * x1, y: y + 90 - 84 * y1 },
          end: { x: 54 + 378 * x2, y: y + 90 - 84 * y2 }, thickness: 1.5, color: rgb(0.09, 0.19, 0.33) });
      }
    }
    page.drawText(mark.at.toISOString() + ' (UTC)', { x: 48, y: y - 23, size: 10, font });
  }
  return Buffer.from(await pdf.save());
}

const eventSelect = { action: true, actorId: true, actorIdentity: true, details: true, documentHash: true, createdAt: true } satisfies Prisma.InspectionHandoverEventSelect;
type Event = Prisma.InspectionHandoverEventGetPayload<{select: typeof eventSelect}>;
type Row = InspectionHandoverVersion & { events: Event[] };
const events = { events: { select: eventSelect } } as const;
const find = (row: Row, action: string) => row.events.find((e) => e.action === action);
const responseSchema = z.object({ response: z.enum(['AGREE', 'CONCERN']), itemKeys: z.array(id), comment: note.optional() });
const issuer = z.object({ agencyId: id, agencyIdentity: id });
const markSchema = z.object({ strokes: strokesInput, name: z.string() });
const concern = (row: Row) => {
  const action = find(row, 'ACKNOWLEDGE');
  return action ? responseSchema.parse(action.details).response === 'CONCERN' : false;
};
function show(row: Row, actor: Actor, current: boolean, subject: string, tenant = false) {
  const issue = find(row, 'ISSUE'), ack = find(row, 'ACKNOWLEDGE'), signed = find(row, 'SIGN_TENANT'), completed = find(row, 'SIGN_AGENCY');
  const s = snapshotSchema.parse(row.snapshot);
  return {
    id: row.id, kind: row.kind, version: row.version, current,
    lease: s.lease, property: s.property, unit: s.unit, tenant: s.tenant, handoverOn: s.handoverOn,
    findings: s.findings, moveIn: s.moveIn, correction: s.correction,
    deposit: s.deposit, goodwill: s.goodwill,
    issuedHash: issue?.documentHash ?? null, signedHash: completed?.documentHash ?? null,
    acknowledgement: ack ? responseSchema.parse(ack.details) : null,
    acknowledgedAt: ack?.createdAt ?? null, tenantSignedAt: signed?.createdAt ?? null,
    completedAt: completed?.createdAt ?? null, custodyVerified: Boolean(find(row,'VERIFY_FUNDS')),
    actions: !current ? [] : tenant
      ? [...(issue && !ack ? ['ACKNOWLEDGE'] : []), ...(ack && !concern(row) && !signed && ack.actorIdentity === subject ? ['SIGN_TENANT'] : [])]
      : [
        ...(finance(actor) && actor.id !== row.preparedBy && (s.deposit || s.goodwill) && !issue && !find(row,'VERIFY_FUNDS') ? ['VERIFY_FUNDS'] : []),
        ...(admin(actor) && actor.id !== row.preparedBy && !issue && ((!s.deposit && !s.goodwill) || find(row,'VERIFY_FUNDS')) ? ['ISSUE'] : []),
        ...(admin(actor) && issue && issuer.parse(issue.details).agencyId === actor.id && issuer.parse(issue.details).agencyIdentity === subject && actor.id === agencyId() && actor.id !== row.preparedBy && actor.id !== row.tenantUserId && signed && !completed ? ['SIGN_AGENCY'] : []),
      ],
  };
}

async function bound(tx: Tx, row: InspectionHandoverVersion) {
  const lease = await tx.lease.findUnique({ where: { id: row.leaseId },
    select: { tenantId: true, tenant: { select: { userId: true, maintenanceBindingRevision: true,
      user: { select: { supabaseId: true, status: true } } } } } });
  return lease?.tenantId === row.tenantId && lease.tenant.userId === row.tenantUserId &&
    lease.tenant.maintenanceBindingRevision === row.bindingRevision &&
    lease.tenant.user?.status === 'ACTIVE' && lease.tenant.user.supabaseId === row.tenantIdentity;
}
async function latest(tx: Tx, row: InspectionHandoverVersion) {
  return !(await tx.inspectionHandoverVersion.findFirst({ where: {
    leaseId: row.leaseId, kind: row.kind, version: { gt: row.version },
  }, select: { id: true } }));
}

router.use('/inspection-handovers', (_req, res, next) => {
  if (!allowed()) return next(notFound());
  res.set('Cache-Control', 'private, no-store');
  next();
}, asyncHandler(authenticate));
const root = '/inspection-handovers';

router.get(root, asyncHandler(async (req, res) => {
  const q = z.object({ before: z.string().uuid().optional() }).strict().parse(req.query);
  res.json(await txRun(async (tx) => {
    const actor = await caller(tx, req);
    const staff = admin(actor) || finance(actor);
    const prepares = !staff && can(actor, Permission.INSPECTION_EXECUTE) &&
      actor.roles.some((role) => role === RoleName.CARETAKER || role === RoleName.PROPERTY_MANAGER);
    if (!staff && !prepares && !actor.roles.includes(RoleName.TENANT)) throw new ForbiddenError();
    const where: Prisma.InspectionHandoverVersionWhereInput = staff ? {} : prepares ? {
      preparedBy: actor.id,
      inspection: { assignment: { is: {
        ...effective(actor, new Date()), capabilities: { has: 'INSPECTION_EXECUTE' },
      } } },
    } : {
      tenantUserId: actor.id, tenantIdentity: req.user!.supabaseId, events: { some: { action: 'ISSUE' } },
    };
    if (q.before && !await tx.inspectionHandoverVersion.findFirst({ where: { ...where, id: q.before } })) throw notFound();
    const rows = await tx.inspectionHandoverVersion.findMany({
      where, include: events, take: 26, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
    });
    const items = [];
    for (const row of rows.slice(0, 25)) {
      const linked = await bound(tx, row);
      if (linked || staff) items.push(show(row, actor, linked && await latest(tx, row), req.user!.supabaseId, !staff && !prepares));
    }
    return { items, next: rows.length > 25 ? rows[24]?.id : null };
  }));
}));


router.get(root + '/notifications', asyncHandler(async (req, res) => {
  res.json(await txRun(async (tx) => {
    const actor = await caller(tx, req);
    if (!actor.roles.includes(RoleName.TENANT)) return { count: 0 };
    const candidates = await tx.inspectionHandoverVersion.findMany({ where: {
      tenantUserId: actor.id, tenantIdentity: req.user!.supabaseId,
      events: { some: { action: 'ISSUE' }, none: { action: 'ACKNOWLEDGE' } },
    }, take: 50 });
    let count = 0;
    for (const row of candidates) if (await bound(tx,row) && await latest(tx,row)) count++;
    return { count };
  }));
}));

router.get(root + '/lease-options', asyncHandler(async (req, res) => {
  const { inspectionId, q } = z.object({ inspectionId: z.string().uuid(), q: z.string().trim().max(100).default('') }).strict().parse(req.query);
  res.json(await txRun(async (tx) => {
    const actor = await caller(tx, req);
    const inspection = await tx.inspection.findFirst({ where: {
      id: inspectionId, unitId: { not: null }, status: 'FINALISED',
      template: { templateKey: 'property-inspection-annex-1' },
      ...(admin(actor) ? {} : { assignment: { is: {
        ...effective(actor, new Date()), capabilities: { has: 'INSPECTION_EXECUTE' },
      } } }),
    }, select: { unitId: true } });
    if (!inspection?.unitId || (!admin(actor) && !can(actor,Permission.INSPECTION_EXECUTE))) throw notFound();
    const leases = await tx.lease.findMany({ where: {
      unitId: inspection.unitId, status: { in: ['ACTIVE','TERMINATED','EXPIRED'] },
      reference: { contains: q, mode: 'insensitive' },
      tenant: { user: { status: 'ACTIVE' } },
    }, orderBy: { startDate: 'desc' }, take: 25, select: { reference: true } });
    return { options: leases.map(({ reference }) => ({ id: reference, label: reference })) };
  }));
}));

router.post(root, asyncHandler(async (req, res) => {
  const input = preparation.parse(req.body);
  const row = await txRun(async (tx) => {
    const actor = await caller(tx, req, true);
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM leases WHERE reference = ${input.leaseReference} FOR UPDATE`;
    if (!locked) throw notFound();
    const lease = await tx.lease.findUnique({
      where: { id: locked.id },
      select: { id: true, reference: true, status: true, tenantId: true, unitId: true, moveInDate: true,
        actualEndDate: true, endDate: true, startDate: true,
        unit: { select: { reference: true, propertyId: true, property: { select: { name: true } } } },
      },
    });
    if (!lease || !['ACTIVE','TERMINATED','EXPIRED'].includes(lease.status)) throw notFound();
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${input.inspectionId} FOR UPDATE`;
    const inspection = await tx.inspection.findFirst({
      where: { id: input.inspectionId, unitId: lease.unitId, propertyId: lease.unit.propertyId,
        status: 'FINALISED', template: { templateKey: 'property-inspection-annex-1' } },
      include: { template: true, findings: { orderBy: { revision: 'desc' }, distinct: ['itemKey'] } },
    });
    if (!inspection) throw notFound();
    if (!admin(actor)) {
      if (!can(actor, Permission.INSPECTION_EXECUTE)) throw new ForbiddenError();
      await tx.$queryRaw`SELECT id FROM property_management_assignments WHERE id = ${inspection.assignmentId} FOR SHARE`;
      if (!await tx.propertyManagementAssignment.findFirst({ where: {
        ...effective(actor, new Date()), id: inspection.assignmentId,
        propertyId: inspection.propertyId, capabilities: { has: 'INSPECTION_EXECUTE' },
      } })) throw notFound();
    }
    if (await tx.inspectionHandoverVersion.findFirst({ where: {
      inspectionId: inspection.id, OR: [{ leaseId: { not: lease.id } }, { kind: { not: input.kind } }],
    }, select: { id: true } })) throw new ConflictError('Use a separate inspection for this lease or handover type.');
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${lease.tenantId} FOR SHARE`;
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: lease.tenantId },
      select: { firstName: true, lastName: true, userId: true, maintenanceBindingRevision: true,
        user: { select: { supabaseId: true, status: true } } },
    });
    if (!tenant.userId || tenant.user?.status !== 'ACTIVE') throw new ConflictError('Link an active tenant account first.');
    const boundary = input.kind === 'MOVE_IN' ? lease.moveInDate ?? lease.startDate : lease.actualEndDate ??
      (['TERMINATED', 'EXPIRED'].includes(lease.status) ? lease.endDate : null);
    const today = nairobiDate(new Date());
    if (!boundary || boundary.toISOString().slice(0, 10) > today ||
      [input.deposit, input.goodwill].some((entry) => entry && entry.paidOn > today)) {
      throw new ConflictError('Use an effective handover date and payment references dated today or earlier.');
    }
    const previous = await tx.inspectionHandoverVersion.findFirst({
      where: { leaseId: lease.id, kind: input.kind }, include: events, orderBy: { version: 'desc' },
    });
    if (previous && (find(previous,'SIGN_AGENCY') || !input.correction ||
      (find(previous,'ISSUE') && !concern(previous)))) {
      throw new ConflictError('A replacement requires an unpublished draft or a recorded concern and a correction reason.');
    }
    const prior = input.kind === 'MOVE_OUT' ? await tx.inspectionHandoverVersion.findFirst({
      where: { leaseId: lease.id, kind: 'MOVE_IN', events: { some: { action: 'SIGN_AGENCY' } } },
      include: events, orderBy: { version: 'desc' },
    }) : null;
    const checklist = z.array(z.object({ key: id, label: note })).parse(inspection.template.items);
    const findings = checklist.flatMap(({ key, label }) => {
      const finding = inspection.findings.find((f) => f.itemKey === key);
      return finding ? [{ key, label, condition: finding.condition, summary: finding.summary }] : [];
    });
    const snapshot: Snapshot = {
      property: lease.unit.property.name, unit: lease.unit.reference, lease: lease.reference,
      tenant: tenant.firstName + ' ' + tenant.lastName, handoverOn: boundary.toISOString().slice(0, 10),
      inspectedOn: nairobiDate(inspection.startsAt), templateVersion: inspection.template.version,
      findings, moveIn: prior ? snapshotSchema.parse(prior.snapshot).findings : null,
      moveInHash: prior ? find(prior,'SIGN_AGENCY')?.documentHash ?? null : null,
      correction: input.correction ?? null, deposit: input.deposit, goodwill: input.goodwill,
    };
    const created = await tx.inspectionHandoverVersion.create({ data: {
      leaseId: lease.id, inspectionId: inspection.id, kind: input.kind, version: (previous?.version ?? 0) + 1,
      tenantId: lease.tenantId, tenantUserId: tenant.userId, tenantIdentity: tenant.user.supabaseId,
      bindingRevision: tenant.maintenanceBindingRevision, preparedBy: actor.id, snapshot,
    } });
    await auditService.logInTransaction(tx, { requestId: req.id, userId: actor.id, actorType: ActorType.USER,
      entity: 'InspectionHandover', entityId: created.id, action: 'INSPECTION_HANDOVER_PREPARE',
      newValues: { leaseId: lease.id, inspectionId: inspection.id, version: created.version },
    });
    return created;
  });
  res.status(201).json({ id: row.id, version: row.version });
}));

router.get(root + '/:id/document', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params['id']);
  const query = z.object({ copy: z.enum(['issued','signed']).default('issued') }).strict().parse(req.query);
  const file = await txRun(async (tx) => {
    const actor = await caller(tx, req);
    const row = await tx.inspectionHandoverVersion.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (!admin(actor) && !finance(actor) && !(actor.roles.includes(RoleName.TENANT) && row.tenantUserId === actor.id &&
      row.tenantIdentity === req.user!.supabaseId && await bound(tx,row))) throw notFound();
    const file = await tx.inspectionHandoverEvent.findUnique({ where: { versionId_action: {
      versionId: id, action: query.copy === 'signed' ? 'SIGN_AGENCY' : 'ISSUE',
    } }, select: { pdf: true, documentHash: true } });
    if (!file?.pdf || file.documentHash !== documentHash(file.pdf)) throw notFound();
    return file.pdf;
  });
  res.type('pdf').attachment('annex-1-' + query.copy + '-' + id + '.pdf').send(file);
}));

router.post(root + '/:id/actions', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params['id']);
  const input = decision.parse(req.body);
  const response = await txRun(async (tx) => {
    const actor = await caller(tx, req, true);
    const initial = await tx.inspectionHandoverVersion.findUnique({ where: { id }, select: { leaseId: true, tenantId: true } });
    if (!initial) throw notFound();
    await tx.$queryRaw`SELECT id FROM leases WHERE id = ${initial.leaseId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${initial.tenantId} FOR SHARE`;
    const row = await tx.inspectionHandoverVersion.findUniqueOrThrow({ where: { id }, include: events });
    const subject = req.user!.supabaseId;
    const tenant = row.tenantUserId === actor.id && row.tenantIdentity === subject && actor.roles.includes(RoleName.TENANT);
    if (!admin(actor) && !finance(actor) && !tenant) throw notFound();
    if (!await bound(tx,row) || !await latest(tx,row)) throw new ConflictError('This handover version or identity changed.');
    const issued = find(row,'ISSUE');
    if ('hash' in input && issued?.documentHash !== input.hash) throw new ConflictError('Review the exact issued document before continuing.');
    const s = snapshotSchema.parse(row.snapshot);
    const now = new Date();
    let details: Prisma.InputJsonValue = {};
    let pdf: Buffer | undefined;
    switch (input.action) {
      case 'VERIFY_FUNDS':
        if (!finance(actor) || actor.id === row.preparedBy || actor.id === row.tenantUserId) throw new ForbiddenError();
        if (issued || (!s.deposit && !s.goodwill)) throw new ConflictError('No unissued payment references to verify.');
        break;
      case 'ISSUE': {
        if (!admin(actor) || actor.id === row.preparedBy || actor.id === row.tenantUserId) throw new ForbiddenError();
        if ((s.deposit || s.goodwill) && !find(row,'VERIFY_FUNDS')) throw new ConflictError('Finance must verify the supplied references.');
        if (!issued) {
          const designated = agencyId();
          if (!designated || [row.preparedBy, row.tenantUserId].includes(designated)) {
            throw new ConflictError('Configure an independent UAT agency signatory first.');
          }
          const agency = await tx.user.findFirst({ where: { id: designated, status: 'ACTIVE',
            userRoles: { some: { role: { name: RoleName.ADMIN } } },
          }, select: { supabaseId: true } });
          if (!agency) throw new ConflictError('The agency signatory must have an active administrator account.');
          details = { agencyId: designated, agencyIdentity: agency.supabaseId };
          pdf = await issuedPdf(s, row);
        }
        break;
      }
      case 'ACKNOWLEDGE':
        if (!tenant) throw notFound();
        if (input.response === 'CONCERN' && (!input.comment || !input.itemKeys.length ||
          input.itemKeys.some((key) => !s.findings.some((finding) => finding.key === key)))) {
          throw new ConflictError('Choose the disputed checklist items and enter a comment.');
        }
        if (input.response === 'AGREE' && input.itemKeys.length) throw new ConflictError('Select concern to dispute an item.');
        details = { response: input.response, itemKeys: [...new Set(input.itemKeys)], ...(input.comment ? { comment: input.comment } : {}) };
        break;
      case 'SIGN_TENANT':
      case 'SIGN_AGENCY': {
        const party = input.action === 'SIGN_TENANT';
        if (party ? !tenant : !admin(actor) || actor.id !== agencyId() ||
          actor.id === row.preparedBy || actor.id === row.tenantUserId || !issued ||
          issuer.parse(issued.details).agencyId !== actor.id ||
          issuer.parse(issued.details).agencyIdentity !== subject) throw new ForbiddenError();
        const acknowledgement = find(row,'ACKNOWLEDGE');
        if (!acknowledgement || concern(row) || acknowledgement.actorIdentity !== row.tenantIdentity) {
          throw new ConflictError('Tenant acknowledgement without unresolved concerns is required.');
        }
        const account = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { fullName: true, email: true } });
        const name = account.fullName ?? account.email;
        details = { name, strokes: input.strokes };
        if (!party && !find(row,'SIGN_AGENCY')) {
          const sign = find(row,'SIGN_TENANT');
          if (!sign || sign.actorIdentity !== row.tenantIdentity || sign.documentHash !== input.hash) throw new ConflictError('The tenant must sign first.');
          const source = await tx.inspectionHandoverEvent.findUniqueOrThrow({ where: {versionId_action: {versionId: id, action: 'ISSUE'}}, select: {pdf:true} });
          if (!source.pdf || documentHash(source.pdf) !== input.hash) throw new ConflictError('The issued document failed verification.');
          const mark = markSchema.parse(sign.details);
          pdf = await signedPdf(source.pdf, input.hash, [
            { label: 'Tenant', name: mark.name, strokes: mark.strokes, at: sign.createdAt },
            { label: 'Agency', name, strokes: input.strokes, at: now },
          ]);
          details = { ...details, issuedHash: input.hash };
        }
        break;
      }
    }
    const existing = find(row,input.action);
    if (existing) {
      if (existing.actorId !== actor.id || existing.actorIdentity !== subject ||
        (input.action === 'ACKNOWLEDGE' && JSON.stringify(responseSchema.parse(existing.details)) !== JSON.stringify(responseSchema.parse(details))) ||
        ('strokes' in input && JSON.stringify(markSchema.parse(existing.details).strokes) !== JSON.stringify(input.strokes))) {
        throw new ConflictError('This action is already recorded.');
      }
      return { id, action: existing.action, documentHash: existing.documentHash };
    }
    const document = pdf ? documentHash(pdf) : 'hash' in input ? input.hash : null;
    await tx.inspectionHandoverEvent.create({ data: {
      versionId: id, actorId: actor.id, actorIdentity: subject, action: input.action,
      details, documentHash: document, ...(pdf ? { pdf } : {}), createdAt: now,
    } });
    await auditService.logInTransaction(tx, { requestId: req.id, userId: actor.id, actorType: ActorType.USER,
      entity: 'InspectionHandover', entityId: id, action: 'INSPECTION_HANDOVER_' + input.action,
      newValues: { version: row.version, issuedHash: 'hash' in input ? input.hash : document, documentHash: document },
    });
    return { id, action: input.action, documentHash: document };
  });
  res.json(response);
}));
