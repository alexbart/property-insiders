import { createHash, timingSafeEqual } from 'node:crypto';
import express, {
  Router,
  type ErrorRequestHandler,
  type RequestHandler,
} from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { moneyString, parseMoney } from './money';

const callbackBase = '/webhooks/c2b';
const evidenceBase = '/finance/daraja-sandbox';
const stagingOrigin = 'https://staging.property-insiders.co.ke';
const tokenPattern = /^[a-f0-9]{64}$/;
const numericText = z.union([z.string(), z.number()]).transform(String);
const shortcode = numericText.pipe(z.string().regex(/^\d{5,10}$/));
const callbackFields = z.object({ BusinessShortCode: shortcode });
const confirmationFields = callbackFields.extend({
  TransID: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{5,32}$/)
    .transform((value) => value.toUpperCase()),
  TransTime: numericText.pipe(z.string().regex(/^20\d{12}$/)),
  TransAmount: numericText.pipe(z.string().max(18)),
  MSISDN: numericText.pipe(z.string().max(40)).nullish(),
  FirstName: z.string().max(80).nullish(),
  MiddleName: z.string().max(80).nullish(),
  LastName: z.string().max(80).nullish(),
  BillRefNumber: z
    .string()
    .trim()
    .max(80)
    .refine((value) => !value.includes('\0'))
    .nullish(),
});
const receiptId = z.string().min(1).max(64);
const pageParam = z.coerce.number().int().min(1).max(10000).default(1);
const ok = { ResultCode: '0', ResultDesc: 'Accepted' };
const declined = { ResultCode: 'C2B00016', ResultDesc: 'Rejected' };

function settings() {
  const secret = process.env['DARAJA_SANDBOX_CALLBACK_TOKEN'] ?? '';
  const merchant = process.env['DARAJA_SANDBOX_SHORTCODE'] ?? '';
  if (
    process.env['DARAJA_SANDBOX_ENABLED'] !== 'true' ||
    process.env['VERCEL'] ||
    (process.env['NODE_ENV'] === 'production' &&
      process.env['CORS_ORIGIN'] !== stagingOrigin) ||
    !tokenPattern.test(secret) ||
    !shortcode.safeParse(merchant).success
  ) {
    return null;
  }
  return { secret, merchant };
}

const authorisedCallback: RequestHandler = (req, res, next) => {
  const config = settings();
  const received = req.params['token'] ?? '';
  if (
    !config ||
    !tokenPattern.test(received) ||
    !timingSafeEqual(Buffer.from(config.secret), Buffer.from(received))
  ) {
    res.status(404).json({ error: 'Callback unavailable' });
    return;
  }
  next();
};

function nairobiTransactionTime(value: string) {
  const dateText =
    value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6, 8);
  const timeText =
    value.slice(8, 10) + ':' + value.slice(10, 12) + ':' + value.slice(12, 14);
  const civil = dateText + 'T' + timeText;
  // Check the local calendar before applying Nairobi's offset, including impossible dates.
  const calendar = new Date(civil + 'Z');
  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 19) !== civil
  ) {
    throw new ValidationError('Invalid transaction time');
  }
  return new Date(civil + '+03:00');
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function normalisePhone(value: string | null | undefined) {
  const digits = value?.replace(/[\s().+-]/g, '') ?? '';
  const local = /^(?:00254|254|0)?([17]\d{8})$/.exec(digits)?.[1];
  return local ? '254' + local : null;
}

function normaliseName(parts: Array<string | null | undefined>) {
  const text = parts.filter(Boolean).join(' ').normalize('NFC').toLowerCase();
  if (text.includes('*')) return null;
  const tokens = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  return tokens.length >= 2 ? tokens.sort().join(' ') : null;
}

export const darajaCallbackRouter = Router();
const jsonBody = express.json({ limit: '8kb' });
darajaCallbackRouter.post(
  callbackBase + '/:token/validation',
  authorisedCallback,
  jsonBody,
  (req, res) => {
    const fields = callbackFields.safeParse(req.body);
    res.json(
      !fields.success
        ? declined
        : fields.data.BusinessShortCode === settings()?.merchant
          ? ok
          : { ...declined, ResultCode: 'C2B00015' },
    );
  },
);

darajaCallbackRouter.post(
  callbackBase + '/:token/confirmation',
  authorisedCallback,
  jsonBody,
  asyncHandler(async (req, res) => {
    const payload = confirmationFields.safeParse(req.body);
    if (
      !payload.success ||
      payload.data.BusinessShortCode !== settings()?.merchant
    ) {
      res.status(400).json(declined);
      return;
    }
    const {
      BusinessShortCode,
      TransID,
      TransTime,
      TransAmount,
      BillRefNumber,
    } = payload.data;
    const transactionAt = nairobiTransactionTime(TransTime);
    const amountMinor = parseMoney(TransAmount);
    const accountReference = BillRefNumber || null;
    const payerPhone = normalisePhone(payload.data.MSISDN);
    const payerName = normaliseName([payload.data.FirstName, payload.data.MiddleName, payload.data.LastName]);
    const fingerprint = digest(
      JSON.stringify([
        transactionAt.toISOString(),
        amountMinor.toString(),
        accountReference,
      ]),
    );

    await prisma.$transaction(async (tx) => {
      const identity = {
        shortcode: BusinessShortCode,
        transactionCode: TransID,
      };
      const inserted = await tx.darajaSandboxReceipt.createMany({
        data: {
          ...identity,
          transactionAt,
          amountMinor,
          accountReference,
          payerPhone,
          payerName,
          fingerprint,
        },
        skipDuplicates: true,
      });
      if (!inserted.count) {
        await tx.darajaSandboxReceipt.updateMany({
          where: {
            ...identity,
            OR: [
              { fingerprint: { not: fingerprint } },
              ...(payerPhone ? [{ AND: [{ payerPhone: { not: null } }, { payerPhone: { not: payerPhone } }] }] : []),
              ...(payerName ? [{ AND: [{ payerName: { not: null } }, { payerName: { not: payerName } }] }] : []),
            ],
            conflictAt: null,
          },
          data: { conflictAt: new Date() },
        });
      }
    });
    res.json(ok);
  }),
);

// Keep callback URLs, tokens, and payloads out of generic error logs and responses.
const callbackError: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  _next,
) => {
  if (
    (error instanceof AppError && error.code === 'VALIDATION_ERROR') ||
    (error instanceof SyntaxError && 'status' in error && error.status === 400)
  ) {
    res.status(400).json(declined);
  } else if (
    error instanceof Error &&
    'status' in error &&
    error.status === 413
  ) {
    res.status(413).json(declined);
  } else if (error instanceof URIError) {
    res.status(404).json({ error: 'Callback unavailable' });
  } else {
    req.log.error('Daraja sandbox callback could not be recorded');
    res.status(503).json({ error: 'Callback temporarily unavailable' });
  }
};
darajaCallbackRouter.use(callbackBase, callbackError);
darajaCallbackRouter.use(callbackBase, (_req, res) => {
  res.status(404).json({ error: 'Callback unavailable' });
});

export const darajaEvidenceRouter = Router();
const login = asyncHandler(authenticate);
darajaEvidenceRouter.use(
  evidenceBase,
  (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next(settings() ? undefined : new NotFoundError('Daraja sandbox'));
  },
  login,
);

async function requireEvidenceAccess(userId: string, permission: Permission) {
  const { roles, permissions } =
    await authorizationService.getUserPermissions(userId);
  if (!roles.includes(RoleName.ADMIN) || !permissions.includes(permission)) {
    throw new ForbiddenError(
      'Daraja sandbox evidence requires administrator permission',
    );
  }
}

const receiptFields = {
  id: true,
  shortcode: true,
  transactionCode: true,
  amountMinor: true,
  transactionAt: true,
  accountReference: true,
  receivedAt: true,
  conflictAt: true,
  _count: { select: { sms: true } },
} as const;

function serialiseReceipt<T extends { amountMinor: bigint }>(receipt: T) {
  const { amountMinor, ...fields } = receipt;
  return { ...fields, amount: moneyString(amountMinor) };
}

darajaEvidenceRouter.get(
  evidenceBase,
  asyncHandler(async (req, res) => {
    await requireEvidenceAccess(req.user!.id, Permission.PAYMENT_READ);
    const page = pageParam.parse(req.query['page']);
    const [rows, total] = await prisma.$transaction([
      prisma.darajaSandboxReceipt.findMany({
        select: receiptFields,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 25,
        take: 25,
      }),
      prisma.darajaSandboxReceipt.count(),
    ]);
    res.json({ rows: rows.map(serialiseReceipt), total, page });
  }),
);

darajaEvidenceRouter.get(
  evidenceBase + '/:id',
  asyncHandler(async (req, res) => {
    await requireEvidenceAccess(req.user!.id, Permission.PAYMENT_READ);
    const receipt = await prisma.darajaSandboxReceipt.findUnique({
      where: { id: receiptId.parse(req.params['id']) },
      select: {
        ...receiptFields,
        payerPhone: true,
        payerName: true,
        sms: {
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          take: 20,
          select: { id: true, recordedAt: true, text: true },
        },
      },
    });
    if (!receipt) throw new NotFoundError('Daraja sandbox receipt');
    const { payerPhone, payerName, ...visible } = receipt;
    const account = receipt.accountReference?.toLowerCase().replace(/\s/g, '');
    const [matches, existingCapture] = await Promise.all([
      account && !receipt.conflictAt
        ? prisma.$queryRaw<Array<{
            id: string; reference: string; phone: string; alternativePhone: string | null;
            firstName: string; middleName: string | null; lastName: string;
          }>>`
            SELECT l.id, l.reference, t.phone_number AS phone,
                   t.alternative_phone AS "alternativePhone",
                   t.first_name AS "firstName", t.middle_name AS "middleName", t.last_name AS "lastName"
            FROM leases l
            JOIN units u ON u.id = l.unit_id
            JOIN properties p ON p.id = u.property_id
            JOIN tenants t ON t.id = l.tenant_id
            WHERE l.activated_at <= ${receipt.transactionAt}
              AND l.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
              AND l.start_date <= (${receipt.transactionAt} AT TIME ZONE 'Africa/Nairobi')::date
              AND (COALESCE(l.actual_end_date, l.end_date) IS NULL
                OR COALESCE(l.actual_end_date, l.end_date) >= (${receipt.transactionAt} AT TIME ZONE 'Africa/Nairobi')::date)
              AND (
                regexp_replace(lower(l.reference), '[[:space:]]', '', 'g') = ${account}
                OR regexp_replace(lower(u.reference), '[[:space:]]', '', 'g') = ${account}
                OR regexp_replace(lower(p.name || substring(u.reference from '/[0-9]+$')), '[[:space:]]', '', 'g') = ${account}
              )
            LIMIT 2
          `
        : [],
      prisma.payment.findFirst({
        where: {
          method: 'MPESA',
          externalTransaction: { normalizedCode: receipt.transactionCode },
        },
        select: { id: true, reference: true },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const match = matches.length === 1 ? matches[0] : undefined;
    res.json({
      ...serialiseReceipt(visible),
      suggestedLease: match ? { id: match.id, reference: match.reference } : null,
      matchStatus: receipt.conflictAt ? 'CONFLICT' : matches.length > 1 ? 'AMBIGUOUS' : match ? 'MATCHED' : 'UNMATCHED',
      phoneMatches: match && payerPhone
        ? [normalisePhone(match.phone), normalisePhone(match.alternativePhone)].includes(payerPhone)
        : null,
      nameMatches: match && payerName
        ? normaliseName([match.firstName, match.middleName, match.lastName]) === payerName
        : null,
      existingCapture,
    });
  }),
);

darajaEvidenceRouter.post(
  evidenceBase + '/:id/sms',
  asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    await requireEvidenceAccess(userId, Permission.PAYMENT_CAPTURE);
    const id = receiptId.parse(req.params['id']);
    const { text } = z
      .object({ text: z.string().trim().min(1).max(1000) })
      .strict()
      .parse(req.body);
    const receipt = await prisma.darajaSandboxReceipt.findUnique({
      where: { id },
      select: { transactionCode: true, amountMinor: true },
    });
    if (!receipt) throw new NotFoundError('Daraja sandbox receipt');
    const code = /^([A-Z0-9]{5,32})(?=[\s.,:])/i.exec(text)?.[1]?.toUpperCase();
    if (code !== receipt.transactionCode) {
      throw new ValidationError(
        'Paste the confirmation SMS beginning with this transaction code',
      );
    }
    const amount =
      /\b(?:KES|KSH)\.?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,]|\.\d)/i.exec(
        text,
      )?.[1];
    if (
      !amount ||
      parseMoney(amount.replace(/,/g, '')) !== receipt.amountMinor
    ) {
      throw new ValidationError(
        'The first KES amount in the SMS must match the callback amount',
      );
    }

    const fingerprint = digest(text.replace(/\s+/g, ' '));
    const created = await prisma.$transaction(async (tx) => {
      const result = await tx.darajaSandboxSms.createMany({
        data: { receiptId: id, recordedBy: userId, text, fingerprint },
        skipDuplicates: true,
      });
      if (result.count) {
        await auditService.logInTransaction(tx, {
          requestId: req.id,
          actorType: ActorType.USER,
          userId,
          action: 'DARAJA_SANDBOX_SMS_ATTACHED',
          entity: 'DarajaSandboxReceipt',
          entityId: id,
        });
      }
      return result.count > 0;
    });
    res.status(created ? 201 : 200).json({ created });
  }),
);
