import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import {
  ConflictError,
  NotFoundError,
  ForbiddenError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { yearlyReference } from '@lib/yearly-reference';
import { lockPayment, transact, type Actor, type Tx } from './finance-posting';
import { moneyString } from './money';
import { requireAttributionReview } from './financial-evidence';

export const fingerprintOf = (input: unknown) =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex');

const legalIssuer = 'PROPERTY INSIDERS COMMERCIAL AGENCY LTD.';
export const receiptSnapshot = z.object({
  version: z.literal(1),
  number: z.string(),
  legalIssuer: z.string(),
  paymentId: z.string(),
  paymentReference: z.string(),
  paymentMethod: z.string(),
  currency: z.literal('KES'),
  amount: z.string(),
  transactionReference: z.string().nullable(),
  transactionAt: z.string(),
  confirmedAt: z.string(),
  issuedAt: z.string(),
  issuedById: z.string(),
  tenantId: z.string(),
  tenantReference: z.string(),
  tenantName: z.string(),
  unallocated: z.string(),
  allocatedToRent: z.string(),
  allocatedToPenalties: z.string(),
  replacesNumber: z.string().nullable(),
  verificationEvidence: z.string(),
});
export type ReceiptSnapshot = z.infer<typeof receiptSnapshot>;

export const receiptLinks = {
  void: { include: { reversal: { select: { reference: true, kind: true } } } },
  replacement: { select: { id: true, number: true, tenantId: true } },
  replaces: { select: { number: true, tenantId: true } },
} satisfies Prisma.ReceiptInclude;
type ReceiptView = Prisma.ReceiptGetPayload<{ include: typeof receiptLinks }>;

export function receiptView(row: ReceiptView, showEvidence: boolean) {
  const { verificationEvidence, issuedById, ...publicSnapshot } =
    receiptSnapshot.parse(row.snapshot);
  return {
    id: row.id,
    status: row.void ? 'VOID' : 'ISSUED',
    ...publicSnapshot,
    evidenceVerification: row.evidenceReviewId
      ? 'DOCUMENTED_MANUAL_REVIEW'
      : 'LEGACY_MANUAL',
    ...(showEvidence
      ? {
          verificationEvidence,
          issuedById,
          evidenceReviewId: row.evidenceReviewId,
        }
      : {}),
    replacesNumber:
      row.replaces && (showEvidence || row.replaces.tenantId === row.tenantId)
        ? row.replaces.number
        : null,
    replacement:
      row.replacement &&
      (showEvidence || row.replacement.tenantId === row.tenantId)
        ? { id: row.replacement.id, number: row.replacement.number }
        : null,
    void: row.void
      ? { at: row.void.recordedAt.toISOString(), ...row.void.reversal }
      : null,
  };
}

export function liveAllocations(tx: Tx, paymentId: string) {
  return tx.paymentAllocation.findMany({
    where: { paymentId, reversal: null },
    orderBy: { id: 'asc' },
    include: {
      rentCharge: {
        select: { id: true, lease: { select: { tenantId: true } } },
      },
      penaltyEntry: {
        select: {
          rentCharge: {
            select: { id: true, lease: { select: { tenantId: true } } },
          },
        },
      },
    },
  });
}

export async function issueReceipt(
  paymentId: string,
  input: { tenantId: string; evidenceReviewId: string },
  key: string,
  actor: Actor,
) {
  const issueKey = fingerprintOf([actor.id, key]);
  const fingerprint = fingerprintOf([
    paymentId,
    input.tenantId,
    input.evidenceReviewId,
  ]);
  return transact(async (tx, clock) => {
    const access = await authorizationService.getUserPermissionsInTransaction(
      tx,
      actor.id,
    );
    if (
      !access.roles.includes(RoleName.ADMIN) ||
      !access.permissions.includes(Permission.RECEIPT_ISSUE)
    )
      throw new ForbiddenError(
        'Receipt issuance requires administrator permission',
      );
    const payment = await lockPayment(tx, paymentId);
    const priorKey = await tx.receipt.findUnique({
      where: { issueKey },
      include: receiptLinks,
    });
    if (priorKey) {
      if (priorKey.fingerprint !== fingerprint)
        throw new ConflictError(
          'Idempotency key already used for different receipt instructions',
        );
      return {
        receipt: receiptView(
          priorKey,
          access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ),
        ),
        replayed: true,
      };
    }
    const existing = await tx.receipt.findUnique({
      where: { paymentId },
      include: receiptLinks,
    });
    if (existing) {
      if (existing.fingerprint !== fingerprint)
        throw new ConflictError(
          'Payment already has a receipt with different attribution details',
        );
      return {
        receipt: receiptView(
          existing,
          access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ),
        ),
        replayed: true,
      };
    }
    if (
      payment.status !== 'CONFIRMED' ||
      !payment.activeRecognition ||
      !payment.confirmedAt
    )
      throw new ConflictError(
        'Receipt issuance requires a currently recognised payment',
      );
    const tenant = await tx.tenant.findUnique({
      where: { id: input.tenantId },
      select: { id: true, reference: true, firstName: true, lastName: true },
    });
    if (!tenant) throw new NotFoundError('Verified tenant');
    const evidence = await requireAttributionReview(
      tx,
      input.evidenceReviewId,
      payment.id,
      tenant.id,
    );
    const allocations = await liveAllocations(tx, payment.id);
    const charges = new Set<string>();
    let allocatedToRent = 0n;
    let allocatedToPenalties = 0n;
    for (const allocation of allocations) {
      const charge =
        allocation.rentCharge ?? allocation.penaltyEntry?.rentCharge;
      if (!charge || charge.lease.tenantId !== tenant.id)
        throw new ConflictError(
          'Active allocations conflict with the verified tenant attribution',
        );
      charges.add(charge.id);
      if (allocation.rentChargeId)
        allocatedToRent += allocation.allocatedAmountMinor;
      else allocatedToPenalties += allocation.allocatedAmountMinor;
    }
    // Check the latest review for each affected obligation, without using capture hints.
    if (charges.size) {
      const reviews = await tx.paymentPerformanceReview.findMany({
        where: { rentChargeId: { in: [...charges] } },
        distinct: ['rentChargeId'],
        orderBy: [
          { effectiveDate: 'desc' },
          { recordedAt: 'desc' },
          { id: 'desc' },
        ],
        select: { rentChargeId: true, status: true },
      });
      if (reviews.some((review) => review.status === 'UNDER_REVIEW'))
        throw new ConflictError(
          'A linked charge has an unresolved payment dispute',
        );
    }
    const unallocated =
      payment.amountMinor - allocatedToRent - allocatedToPenalties;
    if (unallocated < 0n)
      throw new ConflictError('Payment allocations require reconciliation');
    const [external, previous] = await Promise.all([
      payment.externalTransactionId
        ? tx.externalPaymentTransaction.findUnique({
            where: { id: payment.externalTransactionId },
            select: { normalizedCode: true },
          })
        : null,
      payment.replacesPaymentId
        ? tx.receipt.findUnique({
            where: { paymentId: payment.replacesPaymentId },
            select: { id: true, number: true, tenantId: true },
          })
        : null,
    ]);
    if (payment.method === 'MPESA' && !external)
      throw new ConflictError('M-Pesa transaction identity is missing');
    const number = await yearlyReference(
      'RCT',
      clock.effectiveDate.getUTCFullYear(),
      async (year) => {
        const row = await tx.financialReferenceSequence.upsert({
          where: { prefix_year: { prefix: 'RCT', year } },
          create: { prefix: 'RCT', year, value: 1 },
          update: { value: { increment: 1 } },
        });
        if (row.value > 999999)
          throw new ConflictError('Annual receipt sequence is exhausted');
        return row;
      },
      6,
    );
    const snapshot: ReceiptSnapshot = {
      version: 1,
      number,
      legalIssuer,
      paymentId,
      paymentReference: payment.reference,
      paymentMethod: payment.method,
      currency: 'KES',
      amount: moneyString(payment.amountMinor),
      transactionReference: external?.normalizedCode ?? null,
      transactionAt: payment.transactionAt.toISOString(),
      confirmedAt: payment.confirmedAt.toISOString(),
      issuedAt: clock.recordedAt.toISOString(),
      issuedById: actor.id,
      tenantId: tenant.id,
      tenantReference: tenant.reference,
      tenantName: [tenant.firstName, tenant.lastName].filter(Boolean).join(' '),
      unallocated: moneyString(unallocated),
      allocatedToRent: moneyString(allocatedToRent),
      allocatedToPenalties: moneyString(allocatedToPenalties),
      replacesNumber: previous?.tenantId === tenant.id ? previous.number : null,
      verificationEvidence: evidence.documentReference,
    };
    const row = await tx.receipt.create({
      data: {
        number,
        paymentId,
        tenantId: tenant.id,
        issuedById: actor.id,
        replacesId: previous?.id ?? null,
        evidenceReviewId: evidence.id,
        issueKey,
        fingerprint,
        issuedAt: clock.recordedAt,
        snapshot,
      },
      include: receiptLinks,
    });
    await auditService.logInTransaction(tx, {
      requestId: actor.requestId,
      actorType: ActorType.USER,
      userId: actor.id,
      action: 'RECEIPT_ISSUED',
      entity: 'Receipt',
      entityId: row.id,
      newValues: {
        number,
        paymentReference: payment.reference,
        tenantId: tenant.id,
        amount: snapshot.amount,
      },
    });
    return {
      receipt: receiptView(
        row,
        access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ),
      ),
      replayed: false,
    };
  });
}
