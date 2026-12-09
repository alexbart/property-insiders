import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma, type Payment } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  capturePayment,
  confirmPayment,
  correctCapture,
  normalizedMpesaCode,
  rejectPayment,
} from './finance-posting';
import { moneyString, parseMoney } from './money';

const id = z.string().trim().min(1).max(64);
const time = z.string().datetime({ offset: true });
const code = z.string().trim().min(5).max(32).transform(normalizedMpesaCode);
const capture = z
  .object({
    code,
    amount: z.string().max(18),
    transactionAt: time,
    payerName: z.string().trim().min(1).max(120).optional(),
    payerPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{7,15}$/)
      .optional(),
    accountReference: z.string().trim().min(1).max(80).optional(),
    suggestedTenantId: id.optional(),
    suggestedLeaseId: id.optional(),
    notes: z.string().trim().min(1).max(240).optional(),
  })
  .strict();
const correctionReason = z.enum([
  'WRONG_AMOUNT',
  'WRONG_TRANSACTION_CODE',
  'WRONG_TRANSACTION_TIME',
  'INCORRECT_IDENTIFICATION',
]);
const rejection = z
  .object({
    reason: z.enum([
      'EVIDENCE_MISMATCH',
      'NOT_OUR_PAYBILL',
      'INVALID_TRANSACTION',
      'DUPLICATE_EVIDENCE',
    ]),
  })
  .strict();
const filters = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z
    .enum([
      'PENDING_CONFIRMATION',
      'CONFIRMED',
      'REJECTED',
      'SUPERSEDED',
      'REVERSED',
    ])
    .optional(),
  view: z.enum(['all', 'unidentified', 'unallocated']).default('all'),
  from: time.optional(),
  through: time.optional(),
  search: z.string().trim().max(80).optional(),
});
const mask = (value: string | null) =>
  value
    ? '••••' + value.slice(-Math.min(4, Math.floor(value.length / 2)))
    : null;
const base = '/finance/payment-captures';
export const mpesaRouter = Router();
const login = asyncHandler(authenticate);
mpesaRouter.use(base, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

async function admin(req: Request, permission: Permission) {
  const { roles, permissions } = await authorizationService.getUserPermissions(
    req.user!.id,
  );
  if (!roles.includes(RoleName.ADMIN) || !permissions.includes(permission))
    throw new ForbiddenError(
      'M-Pesa operations require explicit administrator permission',
    );
  const agent = req.header('user-agent');
  return {
    id: req.user!.id,
    requestId: req.id,
    permissions,
    ...(req.ip && isIP(req.ip) ? { ip: req.ip } : {}),
    ...(agent
      ? { userAgentHash: createHash('sha256').update(agent).digest('hex') }
      : {}),
  };
}

function captureInput(body: z.infer<typeof capture>) {
  const paybill = process.env['MPESA_PAYBILL_NUMBER'];
  if (paybill && !/^\d{5,10}$/.test(paybill))
    throw new ValidationError('M-Pesa Paybill configuration is invalid');
  return {
    method: 'MPESA' as const,
    code: body.code,
    amountMinor: parseMoney(body.amount),
    transactionAt: new Date(body.transactionAt),
    ...(paybill ? { paybillNumber: paybill } : {}),
    ...(body.payerName ? { payerName: body.payerName } : {}),
    ...(body.payerPhone ? { payerPhone: body.payerPhone } : {}),
    ...(body.accountReference
      ? { accountReference: body.accountReference }
      : {}),
    ...(body.suggestedTenantId
      ? { suggestedTenantId: body.suggestedTenantId }
      : {}),
    ...(body.suggestedLeaseId
      ? { suggestedLeaseId: body.suggestedLeaseId }
      : {}),
    ...(body.notes ? { notes: body.notes } : {}),
  };
}
const key = (req: Request) =>
  z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,128}$/)
    .parse(req.header('idempotency-key'));
const outcome = (p: Payment) => ({
  id: p.id,
  reference: p.reference,
  status: p.status,
});

const unallocated = Prisma.sql`p.amount_minor - coalesce((
  SELECT sum(a.allocated_amount_minor) FROM payment_allocations a
  WHERE a.payment_id = p.id AND NOT EXISTS (SELECT 1 FROM financial_reversals r WHERE r.allocation_id = a.id)
), 0)`;

function row(
  p: Payment & { externalTransaction: { normalizedCode: string } | null },
  detail = false,
) {
  return {
    ...outcome(p),
    originalAmount: moneyString(p.amountMinor),
    netRecognisedAmount: moneyString(
      p.status === 'CONFIRMED' ? p.amountMinor : 0n,
    ),
    transactionAt: p.transactionAt,
    recordedAt: p.recordedAt,
    confirmedAt: p.confirmedAt,
    effectiveDate:
      p.status === 'CONFIRMED' || p.status === 'REVERSED'
        ? p.effectiveDate.toISOString().slice(0, 10)
        : null,
    code: detail
      ? (p.externalTransaction?.normalizedCode ?? null)
      : mask(p.externalTransaction?.normalizedCode ?? null),
    payerPhone: mask(p.payerPhone),
    payerName: detail ? p.payerName : null,
    accountReference: detail ? p.accountReference : mask(p.accountReference),
    unidentified: p.suggestedTenantId === null,
  };
}

function list(readBody: boolean) {
  return asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_READ);
    const q = filters.parse(
      readBody ? req.body : { ...req.query, search: undefined },
    );
    if (
      q.view === 'unallocated' &&
      !actor.permissions.includes(Permission.PAYMENT_UNALLOCATED_READ)
    )
      throw new ForbiddenError();
    if (q.from && q.through && Date.parse(q.from) > Date.parse(q.through))
      throw new ValidationError('Transaction date range is reversed');
    const search = q.search?.replace(/[\\%_]/g, '\\$&');
    const where = Prisma.sql`
      WHERE p.method = 'MPESA'
      ${q.status ? Prisma.sql`AND p.status = ${q.status}::"PaymentStatus"` : Prisma.empty}
      ${q.view === 'unidentified' ? Prisma.sql`AND p.suggested_tenant_id IS NULL` : Prisma.empty}
      ${q.view === 'unallocated' ? Prisma.sql`AND p.active_recognition AND (${unallocated}) > 0` : Prisma.empty}
      ${q.from ? Prisma.sql`AND p.transaction_at >= ${new Date(q.from)}` : Prisma.empty}
      ${q.through ? Prisma.sql`AND p.transaction_at <= ${new Date(q.through)}` : Prisma.empty}
      ${
        search
          ? Prisma.sql`AND EXISTS (SELECT 1 FROM external_payment_transactions e
        WHERE e.id = p.external_transaction_id AND (
          e.normalized_code ILIKE ${'%' + search + '%'} OR p.reference ILIKE ${'%' + search + '%'}
          OR p.payer_name ILIKE ${'%' + search + '%'} OR p.account_reference ILIKE ${'%' + search + '%'}))`
          : Prisma.empty
      }
    `;
    const result = await prisma.$transaction(
      async (tx) => {
        const [total] = await tx.$queryRaw<
          Array<{ count: number }>
        >`SELECT count(*)::int AS count FROM payments p ${where}`;
        const ids = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT p.id FROM payments p ${where}
        ORDER BY p.recorded_at DESC, p.id DESC LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`;
        const payments = await tx.payment.findMany({
          where: { id: { in: ids.map(({ id }) => id) } },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          include: {
            externalTransaction: { select: { normalizedCode: true } },
          },
        });
        return {
          rows: payments.map((payment) => row(payment)),
          total: total?.count ?? 0,
          page: q.page,
          limit: q.limit,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    res.json(result);
  });
}

mpesaRouter.get(base, login, list(false));
mpesaRouter.post(base + '/search', login, list(true));
mpesaRouter.post(
  base,
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_CAPTURE);
    res
      .status(201)
      .json(
        outcome(
          await capturePayment(
            captureInput(capture.parse(req.body)),
            actor,
            key(req),
          ),
        ),
      );
  }),
);
mpesaRouter.post(
  base + '/duplicate-check',
  login,
  asyncHandler(async (req, res) => {
    await admin(req, Permission.PAYMENT_CAPTURE);
    const body = z.object({ code }).strict().parse(req.body);
    const exists = await prisma.externalPaymentTransaction.findUnique({
      where: {
        provider_namespace_normalizedCode: {
          provider: 'MPESA',
          namespace: 'DEFAULT',
          normalizedCode: body.code,
        },
      },
      select: { id: true },
    });
    res.json({ duplicate: !!exists });
  }),
);
mpesaRouter.get(
  base + '/summary',
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_READ);
    const [summary] = await prisma.$queryRaw<
      Array<{
        pending: number;
        rejected: number;
        unidentified: number;
        confirmed: number;
        recognised: string;
        unallocated: string;
      }>
    >`
    SELECT count(*) FILTER (WHERE status='PENDING_CONFIRMATION')::int AS pending,
      count(*) FILTER (WHERE status='REJECTED')::int AS rejected,
      count(*) FILTER (WHERE suggested_tenant_id IS NULL AND status IN ('PENDING_CONFIRMATION','CONFIRMED'))::int AS unidentified,
      count(*) FILTER (WHERE active_recognition)::int AS confirmed,
      coalesce(sum(amount_minor) FILTER (WHERE active_recognition),0)::text AS recognised,
      coalesce(sum(${unallocated}) FILTER (WHERE active_recognition),0)::text AS unallocated
    FROM payments p WHERE method='MPESA'`;
    if (!summary) throw new NotFoundError('Payment summary');
    res.json({
      ...summary,
      recognised: moneyString(summary.recognised),
      unallocated: actor.permissions.includes(
        Permission.PAYMENT_UNALLOCATED_READ,
      )
        ? moneyString(summary.unallocated)
        : null,
    });
  }),
);
mpesaRouter.get(
  base + '/:id',
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_READ);
    const paymentId = id.parse(req.params['id']);
    const result = await prisma.$transaction(
      async (tx) => {
        const payment = await tx.payment.findFirst({
          where: { id: paymentId, method: 'MPESA' },
          include: {
            externalTransaction: { select: { normalizedCode: true } },
            replacedBy: { select: { id: true, reference: true } },
          },
        });
        if (!payment) throw new NotFoundError('Payment capture');
        const events = await tx.auditLog.findMany({
          where: {
            entity: 'Payment',
            entityId: payment.id,
            action: {
              in: [
                'PAYMENT_CAPTURED',
                'PAYMENT_CONFIRMED',
                'PAYMENT_REJECTED',
                'PAYMENT_CAPTURE_CORRECTED',
              ],
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 20,
          select: {
            action: true,
            userId: true,
            requestId: true,
            createdAt: true,
            newValues: true,
          },
        });
        const userIds = [...new Set([payment.actorId, payment.confirmedBy, ...events.map(({ userId }) => userId)]
          .filter((userId): userId is string => Boolean(userId)))];
        const users = await tx.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, fullName: true, email: true },
        });
        const names = new Map(users.map(({ id, fullName, email }) => [id, fullName?.trim() || email]));
        const displayName = (userId: string | null) => userId ? names.get(userId) ?? null : null;
        const [balance] = await tx.$queryRaw<Array<{ remaining: string }>>`
    SELECT (${unallocated})::text AS remaining FROM payments p WHERE p.id=${payment.id} AND p.active_recognition`;
        const remaining = BigInt(balance?.remaining ?? '0');
        return {
          ...row(payment, true),
          paybillNumber: payment.paybillNumber,
          notes: payment.notes,
          suggestedTenantId: payment.suggestedTenantId,
          suggestedLeaseId: payment.suggestedLeaseId,
          capturedBy: payment.actorId,
          confirmedBy: payment.confirmedBy,
          capturedByName: displayName(payment.actorId),
          confirmedByName: displayName(payment.confirmedBy),
          replacesPaymentId: payment.replacesPaymentId,
          replacedBy: payment.replacedBy,
          allocated: moneyString(
            payment.activeRecognition ? payment.amountMinor - remaining : 0n,
          ),
          unallocated: actor.permissions.includes(
            Permission.PAYMENT_UNALLOCATED_READ,
          )
            ? moneyString(remaining)
            : null,
          events: events.map(({ newValues, ...event }) => {
            const reason =
              newValues &&
              typeof newValues === 'object' &&
              !Array.isArray(newValues)
                ? newValues['reason']
                : null;
            const allowed =
              rejection.shape.reason.safeParse(reason).success ||
              correctionReason.safeParse(reason).success;
            return { ...event, actorName: displayName(event.userId), reason: allowed ? reason : null };
          }),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    res.json(result);
  }),
);
mpesaRouter.post(
  base + '/:id/confirm',
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_CONFIRM);
    z.object({ verified: z.literal(true) })
      .strict()
      .parse(req.body);
    res.json(
      outcome(await confirmPayment(id.parse(req.params['id']), actor, true)),
    );
  }),
);
mpesaRouter.post(
  base + '/:id/reject',
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_REJECT);
    res.json(
      outcome(
        await rejectPayment(
          id.parse(req.params['id']),
          rejection.parse(req.body).reason,
          actor,
          true,
        ),
      ),
    );
  }),
);
mpesaRouter.post(
  base + '/:id/replace',
  login,
  asyncHandler(async (req, res) => {
    const actor = await admin(req, Permission.PAYMENT_CAPTURE);
    const { reason, ...body } = capture
      .extend({ reason: correctionReason })
      .parse(req.body);
    res
      .status(201)
      .json(
        outcome(
          await correctCapture(
            id.parse(req.params['id']),
            captureInput(body),
            reason,
            actor,
            key(req),
          ),
        ),
      );
  }),
);
