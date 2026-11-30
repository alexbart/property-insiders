import type { FinancialCorrectionKind, Prisma } from '@prisma/client';
import { z } from 'zod';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  adjustInTransaction,
  correctCaptureInTransaction,
  normalizedMpesaCode,
  outstanding,
  reverseAllocationInTransaction,
  reversePaymentInTransaction,
  transact,
  type Actor,
  type Capture,
  type Target,
  type Tx,
} from './finance-posting';
import { fingerprintOf, liveAllocations } from './receipts';
import { moneyString, parseMoney } from './money';
import { requireProviderReview } from './financial-evidence';

export const financialId = z.string().trim().min(1).max(64);
export const evidenceReference = z.string().trim().min(1).max(120);
export const reasonText = z.string().trim().min(1).max(1000);
export const fingerprintValue = z.string().regex(/^[a-f0-9]{64}$/);
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const amount = z
  .string()
  .max(16)
  .transform((value) => moneyString(parseMoney(value)));
const instant = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const code = z.string().max(32).transform(normalizedMpesaCode);
const common = { targetId: financialId, reason: reasonText, evidenceReference };
const external = z
  .object({
    transactionCode: code,
    amount,
    occurredAt: instant,
    evidenceReviewId: financialId.optional(),
  })
  .strict();

export const correctionInstructions = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('ALLOCATION_REVERSAL') }).strict(),
  z
    .object({
      ...common,
      kind: z.literal('PAYMENT_REVERSAL'),
      reversalKind: z.enum(['INTERNAL', 'EXTERNAL_REVERSAL', 'REFUND']),
      external: external.optional(),
    })
    .strict(),
  z
    .object({
      ...common,
      kind: z.literal('PAYMENT_CORRECTION'),
      amount,
      transactionCode: code.optional(),
      transactionAt: instant,
    })
    .strict(),
  z
    .object({
      ...common,
      kind: z.literal('ADJUSTMENT'),
      targetType: z.enum(['RENT', 'PENALTY']),
      direction: z.enum(['DEBIT', 'CREDIT']),
      amount,
      correctsId: financialId.optional(),
    })
    .strict(),
]);
export type Instructions = z.infer<typeof correctionInstructions>;
export const correctionDecision = z
  .object({
    disposition: z.enum(['APPROVED', 'REJECTED']),
    reason: reasonText,
    fingerprint: fingerprintValue,
    verified: z.literal(true),
  })
  .strict();
type Decision = z.infer<typeof correctionDecision>;

const permissions = {
  ALLOCATION_REVERSAL: [
    Permission.REVERSAL_PROPOSE,
    Permission.REVERSAL_APPROVE,
  ],
  PAYMENT_REVERSAL: [Permission.REVERSAL_PROPOSE, Permission.REVERSAL_APPROVE],
  PAYMENT_CORRECTION: [
    Permission.CORRECTION_PROPOSE,
    Permission.CORRECTION_APPROVE,
  ],
  ADJUSTMENT: [Permission.ADJUSTMENT_PROPOSE, Permission.ADJUSTMENT_APPROVE],
} as const satisfies Record<
  FinancialCorrectionKind,
  readonly [Permission, Permission]
>;

export async function requireCorrectionPermission(
  tx: Tx,
  id: string,
  kind: FinancialCorrectionKind,
  checker: boolean,
) {
  const access = await authorizationService.getUserPermissionsInTransaction(
    tx,
    id,
  );
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ) ||
    !access.permissions.includes(permissions[kind][checker ? 1 : 0])
  )
    throw new ForbiddenError(
      'Financial correction requires the corresponding administrator permission',
    );
}

function allocationTarget(row: {
  rentChargeId: string | null;
  penaltyEntryId: string | null;
}): Target {
  return row.rentChargeId
    ? { rentChargeId: row.rentChargeId }
    : { penaltyEntryId: row.penaltyEntryId! };
}
function adjustmentTarget(
  input: Extract<Instructions, { kind: 'ADJUSTMENT' }>,
): Target {
  return input.targetType === 'RENT'
    ? { rentChargeId: input.targetId }
    : { penaltyEntryId: input.targetId };
}

function noFuture(value: string, now: Date) {
  if (new Date(value) > now)
    throw new ValidationError(
      'Financial evidence cannot be dated in the future',
    );
}

async function assessedState(tx: Tx, input: Instructions, now: Date) {
  if (input.kind === 'ADJUSTMENT') {
    const target = adjustmentTarget(input);
    const obligation =
      input.targetType === 'RENT'
        ? await tx.rentCharge.findUnique({ where: { id: input.targetId } })
        : await tx.penaltyEntry.findUnique({ where: { id: input.targetId } });
    if (!obligation) throw new NotFoundError('Financial obligation');
    const start = await outstanding(tx, target);
    const minor = parseMoney(input.amount);
    let sourceActor: string | null =
      input.direction === 'CREDIT' ? obligation.actorId : null;
    if (input.correctsId) {
      const prior = await tx.financialAdjustment.findUnique({
        where: { id: input.correctsId },
        include: { correctedBy: { select: { id: true } } },
      });
      if (!prior) throw new NotFoundError('Adjustment');
      if (
        prior.correctedBy ||
        prior.rentChargeId !== (target.rentChargeId ?? null) ||
        prior.penaltyEntryId !== (target.penaltyEntryId ?? null) ||
        prior.direction === input.direction ||
        prior.amountMinor !== minor
      )
        throw new ConflictError(
          'A correction must exactly oppose the uncorrected original adjustment',
        );
      sourceActor = prior.actorId;
    }
    if (start < 0n)
      throw new ConflictError(
        'Resolve the obligation balance discrepancy before adjustment',
      );
    const end = start + (input.direction === 'CREDIT' ? -minor : minor);
    if (end < 0n)
      throw new ConflictError(
        'Reverse excess allocations before posting this credit',
      );
    return {
      sourceActors: sourceActor ? [sourceActor] : [],
      amounts: {
        reference: obligation.reference,
        adjustment: input.amount,
        outstandingBefore: moneyString(start),
        outstandingAfter: moneyString(end),
      },
    };
  }

  const specific =
    input.kind === 'ALLOCATION_REVERSAL'
      ? await tx.paymentAllocation.findUnique({
          where: { id: input.targetId },
          include: { reversal: { select: { id: true } } },
        })
      : null;
  if (input.kind === 'ALLOCATION_REVERSAL' && !specific)
    throw new NotFoundError('Allocation');
  if (specific?.reversal)
    throw new ConflictError('Allocation already reversed');
  const payment = await tx.payment.findUnique({
    where: { id: specific?.paymentId ?? input.targetId },
    include: {
      externalTransaction: { select: { normalizedCode: true } },
      receipt: { select: { number: true } },
    },
  });
  if (!payment) throw new NotFoundError('Payment');
  if (!payment.activeRecognition || payment.status !== 'CONFIRMED')
    throw new ConflictError(
      'Only a currently recognised payment can be corrected',
    );

  if (input.kind === 'PAYMENT_REVERSAL') {
    if ((input.reversalKind === 'INTERNAL') === Boolean(input.external))
      throw new ValidationError(
        'Provider reversals and refunds require separate completed transaction evidence',
      );
    if (input.external) {
      noFuture(input.external.occurredAt, now);
      if (new Date(input.external.occurredAt) < payment.transactionAt)
        throw new ValidationError(
          'The provider event predates the original payment',
        );
      if (
        payment.method !== 'MPESA' ||
        input.external.transactionCode ===
          payment.externalTransaction?.normalizedCode
      )
        throw new ValidationError(
          'A different verified M-Pesa evidence code is required',
        );
      if (parseMoney(input.external.amount) !== payment.amountMinor)
        throw new ValidationError(
          'Evidence must cover the full payment amount',
        );
    }
  } else if (input.kind === 'PAYMENT_CORRECTION') {
    noFuture(input.transactionAt, now);
    if ((payment.method === 'MPESA') !== Boolean(input.transactionCode))
      throw new ValidationError(
        'M-Pesa corrections require a replacement transaction code',
      );
  }

  const allocations = await liveAllocations(tx, payment.id);
  const allocated = allocations.reduce(
    (sum, row) => sum + row.allocatedAmountMinor,
    0n,
  );
  if (allocated > payment.amountMinor)
    throw new ConflictError(
      'Resolve the over-allocated payment before posting a correction',
    );
  const active = specific ? [specific] : allocations;
  const byTarget = new Map<
    string,
    { target: Target; ids: string[]; minor: bigint }
  >();
  for (const row of active) {
    const target = allocationTarget(row);
    const key = target.rentChargeId ?? target.penaltyEntryId;
    const entry = byTarget.get(key);
    if (entry) {
      entry.ids.push(row.id);
      entry.minor += row.allocatedAmountMinor;
    } else
      byTarget.set(key, {
        target,
        ids: [row.id],
        minor: row.allocatedAmountMinor,
      });
  }
  const consequences = await Promise.all(
    [...byTarget.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(async ([targetId, entry]) => {
        const before = await outstanding(tx, entry.target);
        if (before < 0n)
          throw new ConflictError(
            'Resolve target balance discrepancies before reversal',
          );
        return {
          targetId,
          targetType: entry.target.rentChargeId ? 'RENT' : 'PENALTY',
          allocationIds: entry.ids,
          reopened: moneyString(entry.minor),
          outstandingBefore: moneyString(before),
          outstandingAfter: moneyString(before + entry.minor),
        };
      }),
  );
  return {
    sourceActors: specific
      ? [specific.actorId]
      : [
          payment.actorId,
          ...(payment.confirmedBy ? [payment.confirmedBy] : []),
          ...allocations.map((allocation) => allocation.actorId),
        ],
    amounts: {
      reference: specific?.reference ?? payment.reference,
      paymentId: payment.id,
      originalAmount: moneyString(payment.amountMinor),
      unallocatedBefore: moneyString(payment.amountMinor - allocated),
      unallocatedAfter: moneyString(
        specific
          ? payment.amountMinor - allocated + specific.allocatedAmountMinor
          : 0n,
      ),
      returnedUnallocated: moneyString(specific?.allocatedAmountMinor ?? 0n),
      netRecognisedAfter: specific ? moneyString(payment.amountMinor) : '0.00',
      replacementUnallocated:
        input.kind === 'PAYMENT_CORRECTION' ? input.amount : null,
      voidsReceipt: specific ? null : (payment.receipt?.number ?? null),
      consequences,
    },
  };
}

async function quote(tx: Tx, input: Instructions, makerId: string, now: Date) {
  const state = await assessedState(tx, input, now);
  let evidenceReviewId: string | null = null;
  if (input.kind === 'PAYMENT_REVERSAL' && input.reversalKind !== 'INTERNAL') {
    if (!input.external?.evidenceReviewId)
      throw new ConflictError(
        'A documented provider evidence review is required; create a fresh preview',
      );
    const evidence = await requireProviderReview(tx, {
      id: input.external.evidenceReviewId,
      kind: input.reversalKind,
      paymentId: input.targetId,
      eventReference: input.external.transactionCode,
      amount: parseMoney(input.external.amount),
      eventAt: input.external.occurredAt,
      makerId,
    });
    evidenceReviewId = evidence.id;
  }
  return {
    ...state,
    evidenceReviewId,
    fingerprint: fingerprintOf({ makerId, input, state }),
  };
}

export function previewCorrection(input: Instructions, actor: Actor) {
  return transact(async (tx, clock) => {
    await requireCorrectionPermission(tx, actor.id, input.kind, false);
    const { amounts, fingerprint } = await quote(
      tx,
      input,
      actor.id,
      clock.recordedAt,
    );
    return { amounts, fingerprint, kind: input.kind, targetId: input.targetId };
  });
}

export const correctionLinks = {
  decision: { include: { execution: true } },
} satisfies Prisma.FinancialCorrectionProposalInclude;
type Proposal = Prisma.FinancialCorrectionProposalGetPayload<{
  include: typeof correctionLinks;
}>;
export function correctionView(row: Proposal) {
  const instructions = correctionInstructions.parse(row.instructions);
  return {
    ...row,
    evidenceVerification: row.evidenceReviewId
      ? 'DOCUMENTED_MANUAL_REVIEW'
      : instructions.kind === 'PAYMENT_REVERSAL' && instructions.external
        ? 'LEGACY_MANUAL'
        : null,
    status: row.decision?.execution
      ? 'EXECUTED'
      : (row.decision?.disposition ?? 'PENDING'),
  };
}
async function audit(
  tx: Tx,
  actor: Actor,
  id: string,
  action: string,
  values: Record<string, unknown>,
) {
  await auditService.logInTransaction(tx, {
    userId: actor.id,
    requestId: actor.requestId,
    actorType: ActorType.USER,
    entity: 'FinancialCorrectionProposal',
    entityId: id,
    action,
    newValues: values,
  });
}

export function proposeCorrection(
  input: Instructions,
  fingerprint: string,
  key: string,
  actor: Actor,
) {
  return transact(async (tx, clock) => {
    await requireCorrectionPermission(tx, actor.id, input.kind, false);
    const previous = await tx.financialCorrectionProposal.findUnique({
      where: {
        makerId_idempotencyKey: { makerId: actor.id, idempotencyKey: key },
      },
      include: correctionLinks,
    });
    if (previous) {
      if (
        previous.fingerprint !== fingerprint ||
        fingerprintOf(correctionInstructions.parse(previous.instructions)) !==
          fingerprintOf(input)
      )
        throw new ConflictError(
          'Idempotency key already used for different correction instructions',
        );
      return { proposal: correctionView(previous), replayed: true };
    }
    const current = await quote(tx, input, actor.id, clock.recordedAt);
    if (current.fingerprint !== fingerprint)
      throw new ConflictError(
        'Correction preview changed; create a fresh preview',
      );
    const proposal = await tx.financialCorrectionProposal.create({
      data: {
        makerId: actor.id,
        kind: input.kind,
        targetId: input.targetId,
        idempotencyKey: key,
        fingerprint,
        instructions: input,
        evidenceReviewId: current.evidenceReviewId,
        preview: current.amounts,
        recordedAt: clock.recordedAt,
      },
      include: correctionLinks,
    });
    await audit(tx, actor, proposal.id, 'FINANCIAL_CORRECTION_PROPOSED', {
      kind: input.kind,
      targetId: input.targetId,
      fingerprint,
    });
    return { proposal: correctionView(proposal), replayed: false };
  });
}

export function decideCorrection(id: string, decision: Decision, actor: Actor) {
  return transact(async (tx, clock) => {
    await tx.$queryRaw`SELECT id FROM financial_correction_proposals WHERE id=${id} FOR UPDATE`;
    const row = await tx.financialCorrectionProposal.findUnique({
      where: { id },
      include: correctionLinks,
    });
    if (!row) throw new NotFoundError('Correction proposal');
    const input = correctionInstructions.parse(row.instructions);
    await requireCorrectionPermission(tx, actor.id, input.kind, true);
    if (row.makerId === actor.id)
      throw new ForbiddenError('The maker cannot review their own proposal');
    if (row.fingerprint !== decision.fingerprint)
      throw new ConflictError('Decision does not match this proposal');
    if (row.decision) {
      if (
        row.decision.checkerId !== actor.id ||
        row.decision.disposition !== decision.disposition ||
        row.decision.reason !== decision.reason
      )
        throw new ConflictError(
          'This proposal already has a different decision',
        );
      return { proposal: correctionView(row), replayed: true };
    }

    const revalidate = async () => {
      const latest = await quote(tx, input, row.makerId, clock.recordedAt);
      if (latest.sourceActors.includes(actor.id))
        throw new ForbiddenError(
          'The original financial actor cannot approve this correction',
        );
      if (latest.fingerprint !== row.fingerprint)
        throw new ConflictError(
          'The proposal is stale; create a fresh preview and proposal',
        );
    };
    if (decision.disposition === 'APPROVED') await revalidate();
    const approved = await tx.financialCorrectionDecision.create({
      data: {
        proposalId: id,
        checkerId: actor.id,
        disposition: decision.disposition,
        reason: decision.reason,
        recordedAt: clock.recordedAt,
      },
    });
    await audit(tx, actor, id, 'FINANCIAL_CORRECTION_' + decision.disposition, {
      decisionId: approved.id,
      fingerprint: row.fingerprint,
    });

    if (decision.disposition === 'APPROVED') {
      let entry: { id: string; reference: string };
      if (input.kind === 'ALLOCATION_REVERSAL') {
        entry = await reverseAllocationInTransaction(
          tx,
          clock,
          input.targetId,
          input.reason,
          actor,
          revalidate,
        );
      } else if (input.kind === 'PAYMENT_REVERSAL') {
        entry = await reversePaymentInTransaction(
          tx,
          clock,
          input.targetId,
          input.reason,
          actor,
          input.reversalKind === 'INTERNAL'
            ? { kind: 'INTERNAL' }
            : {
                kind: input.reversalKind,
                evidenceCode: input.external!.transactionCode,
              },
          revalidate,
        );
      } else if (input.kind === 'ADJUSTMENT') {
        entry = await adjustInTransaction(
          tx,
          clock,
          adjustmentTarget(input),
          {
            direction: input.direction,
            amountMinor: parseMoney(input.amount),
            reason: input.reason,
            ...(input.correctsId ? { correctsId: input.correctsId } : {}),
          },
          actor,
          revalidate,
        );
      } else {
        const original = await tx.payment.findUniqueOrThrow({
          where: { id: input.targetId },
        });
        const corrected: Capture = {
          method: original.method,
          amountMinor: parseMoney(input.amount),
          transactionAt: new Date(input.transactionAt),
          ...(input.transactionCode ? { code: input.transactionCode } : {}),
        };
        for (const key of [
          'payerName',
          'payerPhone',
          'accountReference',
          'notes',
          'paybillNumber',
          'suggestedTenantId',
          'suggestedLeaseId',
        ] as const) {
          const value = original[key];
          if (value !== null) corrected[key] = value;
        }
        entry = await correctCaptureInTransaction(
          tx,
          clock,
          input.targetId,
          corrected,
          input.reason,
          actor,
          undefined,
          revalidate,
        );
      }
      const result = {
        kind: input.kind,
        entityId: entry.id,
        reference: entry.reference,
      };
      await tx.financialCorrectionExecution.create({
        data: {
          decisionId: approved.id,
          result,
          effectiveDate: clock.effectiveDate,
          recordedAt: clock.recordedAt,
        },
      });
      await audit(tx, actor, id, 'FINANCIAL_CORRECTION_EXECUTED', result);
    }
    const complete = await tx.financialCorrectionProposal.findUniqueOrThrow({
      where: { id },
      include: correctionLinks,
    });
    return { proposal: correctionView(complete), replayed: false };
  });
}
