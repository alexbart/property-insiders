import type { FinancialEvidenceReview } from '@prisma/client';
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
  lockPayment,
  normalizedMpesaCode,
  transact,
  type Actor,
  type Tx,
} from './finance-posting';
import { moneyString, parseMoney } from './money';

const id = z.string().trim().min(1).max(64);
const review = {
  paymentId: id,
  documentReference: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .transform((value) => value.toLowerCase()),
  method: z.enum(['MANUAL_DOCUMENT_REVIEW', 'MANUAL_PROVIDER_PORTAL_REVIEW']),
  outcome: z.enum(['VERIFIED', 'DISPUTED', 'REJECTED', 'INCOMPLETE']),
  findings: z.string().trim().min(1).max(1000),
  reuseReason: z.string().trim().min(1).max(1000).optional(),
};
const event = {
  provider: z.literal('MPESA'),
  eventReference: z.string().max(32).transform(normalizedMpesaCode),
  eventAmount: z
    .string()
    .max(16)
    .transform((value) => moneyString(parseMoney(value)))
    .optional(),
  eventAt: z.string().datetime({ offset: true }).optional(),
};
export const evidenceReviewInput = z.discriminatedUnion('kind', [
  z
    .object({ ...review, kind: z.literal('ATTRIBUTION'), tenantId: id })
    .strict(),
  z.object({ ...review, ...event, kind: z.literal('REFUND') }).strict(),
  z
    .object({ ...review, ...event, kind: z.literal('EXTERNAL_REVERSAL') })
    .strict(),
]);
type ReviewInput = z.infer<typeof evidenceReviewInput>;
const latest = [{ reviewedAt: 'desc' }, { id: 'desc' }] as const;

export function evidenceReviewView(row: FinancialEvidenceReview) {
  const { eventAmountMinor, ...rest } = row;
  return {
    ...rest,
    eventAmount:
      eventAmountMinor === null ? null : moneyString(eventAmountMinor),
  };
}

export function recordEvidenceReview(input: ReviewInput, actor: Actor) {
  return transact(async (tx, clock) => {
    const access = await authorizationService.getUserPermissionsInTransaction(
      tx,
      actor.id,
    );
    if (
      !access.roles.includes(RoleName.ADMIN) ||
      !access.permissions.includes(Permission.FINANCIAL_EVIDENCE_REVIEW)
    )
      throw new ForbiddenError(
        'Evidence review requires administrator review permission',
      );
    const payment = await lockPayment(tx, input.paymentId);
    const reused = await tx.financialEvidenceReview.findFirst({
      where: {
        documentReference: input.documentReference,
        paymentId: { not: input.paymentId },
      },
      select: { id: true },
    });
    if (reused && !input.reuseReason)
      throw new ConflictError(
        'Evidence already refers to another payment; document why this source applies to both',
      );
    let tenantId: string | null = null;
    let provider: string | null = null;
    let eventReference: string | null = null;
    let eventAmountMinor: bigint | null = null;
    let eventAt: Date | null = null;
    if (input.kind === 'ATTRIBUTION') {
      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundError('Tenant');
      tenantId = tenant.id;
      // Reading the receipt participates in serialization with a concurrent issuance.
      await tx.receipt.findUnique({
        where: { paymentId: payment.id },
        select: { id: true },
      });
    } else {
      provider = input.provider;
      eventReference = input.eventReference;
      eventAmountMinor = input.eventAmount
        ? parseMoney(input.eventAmount)
        : null;
      eventAt = input.eventAt ? new Date(input.eventAt) : null;
      if (payment.method !== 'MPESA')
        throw new ValidationError(
          'This evidence must relate to an M-Pesa payment',
        );
      const original = payment.externalTransactionId
        ? await tx.externalPaymentTransaction.findUnique({
            where: { id: payment.externalTransactionId },
            select: { normalizedCode: true },
          })
        : null;
      if (!original || original.normalizedCode === eventReference)
        throw new ValidationError('Use a separate provider event reference');
      if (input.outcome === 'VERIFIED') {
        if (
          eventAmountMinor !== payment.amountMinor ||
          !eventAt ||
          eventAt < payment.transactionAt ||
          eventAt > clock.recordedAt
        )
          throw new ValidationError(
            'Verified evidence must establish the completed full amount and a valid event timestamp',
          );
        const other = await tx.financialEvidenceReview.findFirst({
          where: {
            provider,
            eventReference,
            outcome: 'VERIFIED',
            OR: [
              { paymentId: { not: payment.id } },
              { kind: { not: input.kind } },
            ],
          },
          select: { id: true },
        });
        if (other)
          throw new ConflictError(
            'This provider event was already verified for a different payment or event type',
          );
      }
    }
    const row = await tx.financialEvidenceReview.create({
      data: {
        kind: input.kind,
        outcome: input.outcome,
        method: input.method,
        paymentId: payment.id,
        tenantId,
        reviewerId: actor.id,
        documentReference: input.documentReference,
        findings: input.findings,
        reuseReason: input.reuseReason ?? null,
        provider,
        eventReference,
        eventAmountMinor,
        eventAt,
        reviewedAt: clock.recordedAt,
      },
    });
    await auditService.logInTransaction(tx, {
      requestId: actor.requestId,
      actorType: ActorType.USER,
      userId: actor.id,
      action: 'FINANCIAL_EVIDENCE_REVIEW_RECORDED',
      entity: 'FinancialEvidenceReview',
      entityId: row.id,
      newValues: {
        kind: row.kind,
        outcome: row.outcome,
        method: row.method,
        paymentId: payment.id,
        tenantId,
        reusedDocument: !!reused,
      },
    });
    return evidenceReviewView(row);
  });
}

export async function requireAttributionReview(
  tx: Tx,
  id: string,
  paymentId: string,
  tenantId: string,
) {
  const reviews = await tx.financialEvidenceReview.findMany({
    where: { paymentId, kind: 'ATTRIBUTION' },
    orderBy: [...latest],
    distinct: ['tenantId'],
  });
  const matching = reviews.find((row) => row.tenantId === tenantId);
  if (!matching || matching.id !== id || matching.outcome !== 'VERIFIED')
    throw new ConflictError(
      'Select the current verified evidence review for this payment and tenant',
    );
  if (
    reviews.some(
      (row) =>
        row.outcome === 'DISPUTED' ||
        row.outcome === 'INCOMPLETE' ||
        (row.tenantId !== tenantId && row.outcome === 'VERIFIED'),
    )
  )
    throw new ConflictError(
      'Competing or disputed attribution requires a documented resolution',
    );
  return matching;
}

export async function requireProviderReview(
  tx: Tx,
  input: {
    id: string;
    kind: 'REFUND' | 'EXTERNAL_REVERSAL';
    paymentId: string;
    eventReference: string;
    amount: bigint;
    eventAt: string;
    makerId: string;
  },
) {
  const matching = await tx.financialEvidenceReview.findFirst({
    where: {
      kind: input.kind,
      paymentId: input.paymentId,
      provider: 'MPESA',
      eventReference: input.eventReference,
    },
    orderBy: [...latest],
  });
  if (
    !matching ||
    matching.id !== input.id ||
    matching.outcome !== 'VERIFIED' ||
    matching.eventAmountMinor !== input.amount ||
    matching.eventAt?.toISOString() !== input.eventAt
  )
    throw new ConflictError(
      'A current verified completed provider evidence review matching this payment and event is required',
    );
  if (matching.reviewerId === input.makerId)
    throw new ForbiddenError(
      'The correction maker cannot verify the supporting provider evidence',
    );
  return matching;
}
