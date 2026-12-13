import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { Prisma } from '@prisma/client';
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
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { grantFields } from '../landlord-grants/grant-service';
import { landlordRentAmounts } from './arrears-read';
import { type Tx } from './finance-posting';
import {
  activityCsv,
  disclosureScope,
  revision,
  type LandlordActivity,
} from './landlord-reporting';
import { moneyString } from './money';

const root = '/admin/former-owner-disclosures';
const policy = 'M005-S4-PROVISIONAL-V1';
const id = z.string().trim().min(1).max(100);
const note = z.string().trim().min(10).max(500);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const requestSchema = z
  .object({
    landlordId: id,
    propertyId: id,
    requesterEvidence: note,
    ownershipEvidence: note,
    purpose: note,
    recipientId: id,
    recipientEvidence: note,
    corporateAuthority: note.optional(),
    supersedesId: id.optional(),
    startDate: z.string().date(),
    endDate: z.string().date(),
    recordedThrough: z.string().datetime({ offset: true }),
    fields: z
      .array(z.enum(grantFields))
      .min(1)
      .max(grantFields.length)
      .refine((fields) => new Set(fields).size === fields.length),
  })
  .strict();
type CaseScope = z.infer<typeof requestSchema>;
type Field = (typeof grantFields)[number];
const login = asyncHandler(authenticate);
const stale = () =>
  new ConflictError(
    'The case, artifact or approved scope changed. A new review is required',
  );
const digest = (bytes: string | Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const asDate = (d: Date) => d.toISOString().slice(0, 10);
function requireRelease() {
  if (
    process.env['NODE_ENV'] === 'production' ||
    process.env['FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED'] !== 'true'
  )
    throw new ForbiddenError('Former-owner disclosure release is disabled');
}
function encryptionKey() {
  const value = process.env['FORMER_OWNER_DISCLOSURE_ENCRYPTION_KEY'];
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new ConflictError('Private artifact storage is unavailable');
  return Buffer.from(value, 'hex');
}
function encrypt(caseId: string, sha256: string, content: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(caseId + ':' + sha256));
  return {
    nonce,
    encrypted: Buffer.concat([cipher.update(content), cipher.final()]),
    tag: cipher.getAuthTag(),
  };
}
function artifactBytes(artifact: {
  caseId: string;
  sha256: string;
  nonce: Uint8Array;
  tag: Uint8Array;
  encrypted: Uint8Array;
}) {
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey(),
      artifact.nonce,
    );
    decipher.setAAD(Buffer.from(artifact.caseId + ':' + artifact.sha256));
    decipher.setAuthTag(artifact.tag);
    const bytes = Buffer.concat([
      decipher.update(artifact.encrypted),
      decipher.final(),
    ]);
    if (digest(bytes) === artifact.sha256) return bytes;
  } catch {
    throw stale();
  }
  throw stale();
}

async function staff(tx: Tx, req: Request, permission: Permission) {
  const access = await authorizationService.getUserPermissionsInTransaction(
    tx,
    req.user!.id,
  );
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(permission)
  )
    throw new ForbiddenError();
}
async function historicalOwner(tx: Tx, scope: CaseScope, now: Date) {
  const today = nairobiDate(now);
  const through = new Date(scope.recordedThrough);
  if (
    scope.startDate > scope.endDate ||
    scope.endDate >= today ||
    new Date(scope.endDate).getTime() - new Date(scope.startDate).getTime() >
      366 * 86400000 ||
    through > now ||
    nairobiDate(through) < scope.endDate
  )
    throw new ValidationError('Invalid historical period or cutoff');
  const [landlord, shares] = await Promise.all([
    tx.landlord.findUnique({
      where: { id: scope.landlordId },
      select: { type: true },
    }),
    tx.ownershipShare.findMany({
      where: { propertyId: scope.propertyId },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    }),
  ]);
  if (!landlord || (landlord.type === 'CORPORATE' && !scope.corporateAuthority))
    throw new ValidationError(
      'Historical owner or corporate authority evidence is missing',
    );
  const active = (s: (typeof shares)[number], day: string) =>
    asDate(s.startDate) <= day && (!s.endDate || asDate(s.endDate) >= day);
  if (shares.some((s) => s.landlordId === scope.landlordId && active(s, today)))
    throw new ValidationError('The requester currently owns this property');
  const days = new Set([scope.startDate, scope.endDate]);
  for (const s of shares) {
    const dates = [
      asDate(s.startDate),
      s.endDate ? asDate(new Date(s.endDate.getTime() + 86400000)) : null,
    ];
    for (const date of dates)
      if (date && date >= scope.startDate && date <= scope.endDate)
        days.add(date);
  }
  const covered = new Set<string>();
  for (const day of days) {
    const current = shares.filter((s) => active(s, day));
    const own = current.filter((s) => s.landlordId === scope.landlordId);
    if (
      own.length !== 1 ||
      !own[0]!.endDate ||
      asDate(own[0]!.endDate) >= today ||
      new Set(current.map((s) => s.landlordId)).size !== current.length ||
      current.some((s) => s.percentage.lte(0)) ||
      current
        .reduce((sum, s) => sum.add(s.percentage), new Prisma.Decimal(0))
        .gt(100)
    )
      throw new ValidationError(
        'The dates do not fit a coherent ended ownership episode',
      );
    current.forEach((s) => covered.add(s.id));
  }
  return shares
    .filter((s) => covered.has(s.id))
    .map((s) => [
      s.id,
      s.landlordId,
      asDate(s.startDate),
      s.endDate && asDate(s.endDate),
      s.percentage.toString(),
    ]);
}
async function activity(
  tx: Tx,
  scope: CaseScope,
  now: Date,
  generatedAt: Date,
) {
  const ownership = await historicalOwner(tx, scope, now);
  const property = await tx.property.findUnique({
    where: { id: scope.propertyId },
    select: { name: true, reference: true },
  });
  if (!property) throw stale();
  const through = new Date(scope.recordedThrough);
  const selected = await disclosureScope(tx, scope, scope.propertyId, through);
  await disclosureScope(tx, scope, scope.propertyId, now);
  const current = await disclosureScope(
    tx,
    scope,
    scope.propertyId,
    now,
    through,
  );
  if (
    selected.length !== current.length ||
    selected.some((item, index) => item !== current[index])
  )
    throw stale();
  const [row] = await tx.$queryRaw<Array<Record<Field, string>>>(
    landlordRentAmounts(
      { businessDate: scope.endDate, recordedThrough: through },
      selected,
      scope.startDate,
    ),
  );
  const amounts: LandlordActivity['amounts'] = {};
  for (const field of scope.fields) amounts[field] = moneyString(row![field]);
  const report: LandlordActivity = {
    label: 'Historical entitled-period financial activity',
    property,
    startDate: scope.startDate,
    endDate: scope.endDate,
    mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
    businessDate: scope.endDate,
    recordedThrough: through.toISOString(),
    attributionRecordedThrough: through.toISOString(),
    generatedAt: generatedAt.toISOString(),
    amounts,
    currency: 'KES',
  };
  const bytes = Buffer.from(activityCsv(report), 'utf8');
  return {
    report,
    bytes,
    sha256: digest(bytes),
    scopeHash: digest(JSON.stringify([scope, policy, ownership, selected])),
  };
}

async function load(tx: Tx, caseId: string, lock = true) {
  if (lock)
    await tx.$queryRaw`SELECT id FROM former_owner_disclosures WHERE id=${caseId} FOR UPDATE`;
  const row = await tx.formerOwnerCase.findUnique({
    where: { id: caseId },
    include: {
      artifact: true,
      policy: true,
      events: { orderBy: { sequence: 'desc' } },
      recipientVerifications: { orderBy: { sequence: 'desc' } },
    },
  });
  if (!row) throw new NotFoundError('Disclosure case');
  const scope = requestSchema.parse(row.request);
  const landlord = await tx.landlord.findUnique({
    where: { id: scope.landlordId },
    select: { type: true },
  });
  return { ...row, landlordType: landlord?.type };
}
type Case = Awaited<ReturnType<typeof load>>;
const stages = [
  'REQUESTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'RELEASE_AUTHORISED',
  'ARTIFACT_ACCESSED',
  'DELIVERY_CONFIRMED',
];
const state = (row: Case) =>
  row.events.find((event) => stages.includes(event.kind))?.kind;
const held = (row: Case) =>
  row.events.find((event) =>
    ['LEGAL_HOLD_PLACED', 'LEGAL_HOLD_LIFTED'].includes(event.kind),
  )?.kind === 'LEGAL_HOLD_PLACED';
async function event(
  tx: Tx,
  req: Request,
  caseId: string,
  kind: string,
  details: Prisma.InputJsonObject = {},
) {
  await tx.formerOwnerEvent.create({
    data: {
      id: randomUUID(),
      caseId,
      actorId: req.user!.id,
      kind,
      details,
      recordedAt: new Date(),
    },
  });
  await auditService.logInTransaction(tx, {
    userId: req.user!.id,
    requestId: req.id,
    action: 'FORMER_OWNER_' + kind,
    entity: 'FormerOwnerDisclosure',
    entityId: caseId,
  });
}
const readCommitted = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeout: 15000,
};
function operation(
  req: Request,
  permission: Permission,
  callback: (tx: Tx) => Promise<unknown>,
) {
  return prisma.$transaction(async (tx) => {
    await staff(tx, req, permission);
    await revision(tx, true);
    await staff(tx, req, permission);
    return callback(tx);
  }, readCommitted);
}

export const formerOwnerRouter = Router();
formerOwnerRouter.use(root, (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
formerOwnerRouter.post(
  root,
  login,
  asyncHandler(async (req, res) => {
    const scope = requestSchema.parse(req.body);
    const caseId = randomUUID();
    await operation(req, Permission.FORMER_OWNER_PREPARE, async (tx) => {
      await historicalOwner(tx, scope, new Date());
      if (scope.supersedesId) {
        const prior = await load(tx, scope.supersedesId);
        const old = requestSchema.parse(prior.request);
        if (
          !['CANCELLED', 'REJECTED'].includes(state(prior) ?? '') ||
          old.landlordId !== scope.landlordId ||
          old.propertyId !== scope.propertyId
        )
          throw stale();
      }
      await tx.formerOwnerCase.create({
        data: {
          id: caseId,
          request: scope,
          policyVersion: policy,
          preparerId: req.user!.id,
          createdAt: new Date(),
        },
      });
      await event(tx, req, caseId, 'REQUESTED');
    });
    res.status(201).json({ id: caseId });
  }),
);
const recipientVerification = z
  .object({
    priorId: id.nullable(),
    personReference: id,
    relationship: z.enum(['FORMER_OWNER', 'CORPORATE_REPRESENTATIVE']),
    evidenceType: z.enum(['IDENTITY_DOCUMENT', 'CORPORATE_MANDATE']),
    evidenceReference: note,
    authorityReference: note.optional(),
    outcome: z.enum(['VERIFIED', 'REJECTED']),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();
const activeVerification = (row: Case, version?: string) => {
  const proof = row.recipientVerifications[0];
  const scope = requestSchema.parse(row.request);
  const expected =
    row.landlordType === 'CORPORATE'
      ? 'CORPORATE_REPRESENTATIVE'
      : 'FORMER_OWNER';
  if (
    !proof ||
    proof.outcome !== 'VERIFIED' ||
    proof.expiresAt <= new Date() ||
    proof.landlordId !== scope.landlordId ||
    proof.recipientId !== scope.recipientId ||
    proof.relationship !== expected ||
    (version && proof.id !== version)
  ) {
    throw new ConflictError('A current verified recipient record is required');
  }
  return proof;
};
const approvalBinding = z.object({
  verificationId: id,
  sha256: hash,
  scopeHash: hash,
});
function approvalFor(row: Case) {
  const binding = approvalBinding.safeParse(
    row.events.find((entry) => entry.kind === 'APPROVED')?.details,
  );
  if (
    !binding.success ||
    !row.artifact ||
    binding.data.sha256 !== row.artifact.sha256 ||
    binding.data.scopeHash !== row.artifact.scopeHash
  )
    throw stale();
  return binding.data;
}

formerOwnerRouter.post(
  root + '/:id/recipient-verifications',
  login,
  asyncHandler(async (req, res) => {
    const data = recipientVerification.parse(req.body);
    const result = await operation(
      req,
      Permission.FORMER_OWNER_VERIFY_RECIPIENT,
      async (tx) => {
        const row = await load(tx, id.parse(req.params['id']));
        if (row.preparerId === req.user!.id)
          throw new ForbiddenError('The preparer cannot verify the recipient');
        if (
          ![
            'REQUESTED',
            'UNDER_REVIEW',
            'APPROVED',
            'RELEASE_AUTHORISED',
            'ARTIFACT_ACCESSED',
          ].includes(state(row) ?? '')
        )
          throw stale();
        const prior = row.recipientVerifications[0];
        if (data.priorId !== (prior?.id ?? null)) throw stale();
        const scope = requestSchema.parse(row.request);
        const corporate = row.landlordType === 'CORPORATE';
        const expiresAt = new Date(data.expiresAt);
        const recordedAt = new Date();
        if (
          !row.landlordType ||
          expiresAt <= recordedAt ||
          (corporate
            ? data.relationship !== 'CORPORATE_REPRESENTATIVE' ||
              data.evidenceType !== 'CORPORATE_MANDATE' ||
              !data.authorityReference
            : data.relationship !== 'FORMER_OWNER' ||
              data.evidenceType !== 'IDENTITY_DOCUMENT' ||
              data.authorityReference !== undefined)
        )
          throw new ValidationError(
            'Recipient relationship, evidence type or expiry is invalid',
          );
        const entry = await tx.formerOwnerRecipientVerification.create({
          data: {
            ...data,
            authorityReference: data.authorityReference ?? null,
            id: randomUUID(),
            caseId: row.id,
            landlordId: scope.landlordId,
            recipientId: scope.recipientId,
            verifierId: req.user!.id,
            recordedAt,
            expiresAt,
          },
        });
        await event(tx, req, row.id, 'RECIPIENT_VERIFICATION_RECORDED', {
          verificationId: entry.id,
          outcome: entry.outcome,
        });
        return { id: entry.id };
      },
    );
    res.status(201).json(result);
  }),
);
formerOwnerRouter.post(
  root + '/:id/recipient-verifications/:verificationId/revoke',
  login,
  asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: note }).strict().parse(req.body);
    await operation(
      req,
      Permission.FORMER_OWNER_VERIFY_RECIPIENT,
      async (tx) => {
        const row = await load(tx, id.parse(req.params['id']));
        const prior = row.recipientVerifications[0];
        if (
          !prior ||
          prior.id !== id.parse(req.params['verificationId']) ||
          prior.outcome !== 'VERIFIED'
        )
          throw stale();
        const { id: priorId, sequence: _, ...proof } = prior;
        const entry = await tx.formerOwnerRecipientVerification.create({
          data: {
            ...proof,
            id: randomUUID(),
            priorId,
            verifierId: req.user!.id,
            recordedAt: new Date(),
            outcome: 'REVOKED',
          },
        });
        await event(tx, req, row.id, 'RECIPIENT_VERIFICATION_REVOKED', {
          verificationId: entry.id,
          revokes: priorId,
          reason,
        });
      },
    );
    res.status(204).end();
  }),
);
formerOwnerRouter.get(
  root,
  login,
  asyncHandler(async (req, res) => {
    const rows = await prisma.$transaction(async (tx) => {
      await staff(tx, req, Permission.FORMER_OWNER_INSPECT);
      const cases = await tx.formerOwnerCase.findMany({
        take: 100,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true, createdAt: true, preparerId: true, request: true,
          events: { where: { kind: { in: stages } }, orderBy: { sequence: 'desc' }, take: 1, select: { kind: true } },
        },
      });
      return cases.map(({ request, events, ...row }) => {
        const parsed = requestSchema.safeParse(request);
        return {
          ...row,
          state: events[0]?.kind,
          landlordId: parsed.success ? parsed.data.landlordId : null,
          propertyId: parsed.success ? parsed.data.propertyId : null,
        };
      });
    });
    res.json({ rows });
  }),
);
formerOwnerRouter.get(
  root + '/:id',
  login,
  asyncHandler(async (req, res) => {
    const row = await prisma.$transaction(async (tx) => {
      await staff(tx, req, Permission.FORMER_OWNER_INSPECT);
      return load(tx, id.parse(req.params['id']), false);
    });
    res.json({
      id: row.id,
      state: state(row),
      request: row.request,
      policy: row.policy,
      legalHold: held(row),
      recipientVerifications: row.recipientVerifications.map(
        ({ sequence, ...proof }) => ({
          ...proof,
          sequence: sequence.toString(),
        }),
      ),
      artifact: row.artifact
        ? { sha256: row.artifact.sha256, mimeType: row.artifact.mimeType }
        : null,
      events: row.events.map(({ sequence, ...data }) => ({
        ...data,
        sequence: sequence.toString(),
      })),
    });
  }),
);
formerOwnerRouter.post(
  root + '/:id/prepare',
  login,
  asyncHandler(async (req, res) => {
    const caseId = id.parse(req.params['id']);
    const prepared = await operation(
      req,
      Permission.FORMER_OWNER_PREPARE,
      async (tx) => {
        const row = await load(tx, caseId);
        if (state(row) !== 'REQUESTED' || row.preparerId !== req.user!.id)
          throw stale();
        const now = new Date();
        const made = await activity(
          tx,
          requestSchema.parse(row.request),
          now,
          now,
        );
        await tx.formerOwnerArtifact.create({
          data: {
            caseId,
            sha256: made.sha256,
            scopeHash: made.scopeHash,
            generatedAt: now,
            mimeType: 'text/csv',
            ...encrypt(caseId, made.sha256, made.bytes),
          },
        });
        await event(tx, req, caseId, 'UNDER_REVIEW', { sha256: made.sha256 });
        return { sha256: made.sha256, report: made.report };
      },
    );
    res.json(prepared);
  }),
);
formerOwnerRouter.get(
  root + '/:id/review-artifact',
  login,
  asyncHandler(async (req, res) => {
    const preview = await operation(
      req,
      Permission.FORMER_OWNER_APPROVE,
      async (tx) => {
        const row = await load(tx, id.parse(req.params['id']));
        if (
          row.preparerId === req.user!.id ||
          state(row) !== 'UNDER_REVIEW' ||
          !row.artifact
        )
          throw stale();
        const proof = activeVerification(row);
        if (proof.verifierId === req.user!.id)
          throw new ForbiddenError(
            'The recipient verifier cannot independently approve this case',
          );
        const bytes = artifactBytes(row.artifact);
        await event(tx, req, row.id, 'REVIEW_PREVIEWED', {
          sha256: row.artifact.sha256,
          verificationId: proof.id,
        });
        const { sequence: _, ...recipientVerification } = proof;
        return { preview: bytes.toString('utf8'), recipientVerification };
      },
    );
    res.json(preview);
  }),
);
formerOwnerRouter.post(
  root + '/:id/decision',
  login,
  asyncHandler(async (req, res) => {
    const value = z
      .object({
        decision: z.enum(['APPROVED', 'REJECTED']),
        sha256: hash,
        verificationId: id.optional(),
        reason: note,
      })
      .strict()
      .parse(req.body);
    await operation(req, Permission.FORMER_OWNER_APPROVE, async (tx) => {
      const row = await load(tx, id.parse(req.params['id']));
      if (row.preparerId === req.user!.id) throw new ForbiddenError();
      if (
        state(row) !== 'UNDER_REVIEW' ||
        !row.artifact ||
        row.artifact.sha256 !== value.sha256
      )
        throw stale();
      let binding: Prisma.InputJsonObject = {};
      if (value.decision === 'APPROVED') {
        if (!value.verificationId)
          throw new ConflictError(
            'A current verified recipient record is required',
          );
        const proof = activeVerification(row, value.verificationId);
        if (proof.verifierId === req.user!.id)
          throw new ForbiddenError(
            'The recipient verifier cannot independently approve this case',
          );
        binding = {
          verificationId: proof.id,
          scopeHash: row.artifact.scopeHash,
        };
        if (
          !row.events.some(
            (entry) =>
              entry.kind === 'REVIEW_PREVIEWED' &&
              entry.actorId === req.user!.id &&
              approvalBinding
                .pick({ verificationId: true, sha256: true })
                .safeParse(entry.details).data?.verificationId === proof.id &&
              approvalBinding
                .pick({ verificationId: true, sha256: true })
                .safeParse(entry.details).data?.sha256 === value.sha256,
          )
        )
          throw new ConflictError(
            'Preview the exact artifact before approving',
          );

        const current = await activity(
          tx,
          requestSchema.parse(row.request),
          new Date(),
          row.artifact.generatedAt,
        );
        if (
          current.sha256 !== row.artifact.sha256 ||
          current.scopeHash !== row.artifact.scopeHash
        )
          throw stale();
        artifactBytes(row.artifact);
      }
      await event(tx, req, row.id, value.decision, {
        sha256: value.sha256,
        reason: value.reason,
        ...binding,
      });
    });
    res.status(204).end();
  }),
);
formerOwnerRouter.post(
  root + '/:id/cancel',
  login,
  asyncHandler(async (req, res) => {
    const value = z.object({ reason: note }).strict().parse(req.body);
    await operation(req, Permission.FORMER_OWNER_PREPARE, async (tx) => {
      const row = await load(tx, id.parse(req.params['id']));
      if (!['REQUESTED', 'UNDER_REVIEW', 'APPROVED'].includes(state(row) ?? ''))
        throw stale();
      await event(tx, req, row.id, 'CANCELLED', value);
    });
    res.status(204).end();
  }),
);
const handoff = z
  .object({
    recipientId: id,
    verificationId: id,
    sha256: hash,
    deliveryEvidence: note.optional(),
  })
  .strict();
const from = {
  RELEASE_AUTHORISED: ['APPROVED', 'RELEASE_AUTHORISED', 'ARTIFACT_ACCESSED'],
  ARTIFACT_ACCESSED: ['RELEASE_AUTHORISED', 'ARTIFACT_ACCESSED'],
  DELIVERY_CONFIRMED: ['ARTIFACT_ACCESSED', 'DELIVERY_CONFIRMED'],
};
for (const [endpoint, kind] of [
  ['release', 'RELEASE_AUTHORISED'],
  ['download', 'ARTIFACT_ACCESSED'],
  ['delivery', 'DELIVERY_CONFIRMED'],
] as const) {
  formerOwnerRouter.post(
    root + '/:id/' + endpoint,
    login,
    asyncHandler(async (req, res) => {
      requireRelease();
      const value = handoff.parse(req.body);
      if (kind === 'DELIVERY_CONFIRMED' && !value.deliveryEvidence)
        throw new ValidationError('Independent delivery evidence is required');
      const caseId = id.parse(req.params['id']);
      if (kind === 'RELEASE_AUTHORISED')
        await operation(req, Permission.FORMER_OWNER_RELEASE, async (tx) => {
          await load(tx, caseId);
          await event(tx, req, caseId, 'RELEASE_ATTEMPTED');
        });
      const output = await operation(
        req,
        Permission.FORMER_OWNER_RELEASE,
        async (tx) => {
          requireRelease();
          const row = await load(tx, caseId);
          const scope = requestSchema.parse(row.request);
          if (
            !from[kind].includes(state(row) ?? '') ||
            scope.recipientId !== value.recipientId ||
            !row.artifact ||
            row.artifact.sha256 !== value.sha256
          )
            throw stale();
          const binding = approvalFor(row);
          if (binding.verificationId !== value.verificationId) throw stale();
          if (
            kind === 'DELIVERY_CONFIRMED' &&
            !row.events.some(
              (entry) =>
                entry.kind === 'ARTIFACT_ACCESSED' &&
                z
                  .object({ verificationId: id, sha256: hash, recipientId: id })
                  .safeParse(entry.details).data?.verificationId ===
                  value.verificationId,
            )
          )
            throw stale();
          if (kind !== 'DELIVERY_CONFIRMED') {
            activeVerification(row, binding.verificationId);
            const current = await activity(
              tx,
              scope,
              new Date(),
              row.artifact.generatedAt,
            );
            if (
              current.sha256 !== row.artifact.sha256 ||
              current.scopeHash !== row.artifact.scopeHash
            )
              throw stale();
          }
          const bytes = artifactBytes(row.artifact);
          if (
            kind === 'ARTIFACT_ACCESSED' ||
            !row.events.some((entry) => entry.kind === kind)
          )
            await event(tx, req, row.id, kind, value);
          return bytes;
        },
      );
      if (kind === 'ARTIFACT_ACCESSED')
        res
          .attachment('historical-financial-activity.csv')
          .type('text/csv')
          .send(output);
      else res.status(204).end();
    }),
  );
}
formerOwnerRouter.post(
  root + '/:id/retention',
  login,
  asyncHandler(async (req, res) => {
    const value = z
      .object({
        kind: z.enum([
          'LEGAL_HOLD_PLACED',
          'LEGAL_HOLD_LIFTED',
          'RETENTION_EXCEPTION_RECORDED',
          'DELETION_REQUESTED',
        ]),
        reason: note,
        retainThrough: z.string().date().optional(),
      })
      .strict()
      .parse(req.body);
    await operation(req, Permission.FORMER_OWNER_INSPECT, async (tx) => {
      const row = await load(tx, id.parse(req.params['id']));
      if (value.kind === 'DELETION_REQUESTED')
        throw new ForbiddenError(
          'Deletion is disabled under the provisional policy',
        );
      if (value.kind === 'LEGAL_HOLD_LIFTED' && !held(row)) throw stale();
      if (
        value.kind === 'RETENTION_EXCEPTION_RECORDED' &&
        (!value.retainThrough || value.retainThrough < nairobiDate())
      )
        throw new ValidationError('A future preservation date is required');
      await event(tx, req, row.id, value.kind, {
        reason: value.reason,
        ...(value.retainThrough ? { retainThrough: value.retainThrough } : {}),
      });
    });
    res.status(204).end();
  }),
);
