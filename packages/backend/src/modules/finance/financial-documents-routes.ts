import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  correctionDecision,
  correctionInstructions,
  correctionLinks,
  correctionView,
  decideCorrection,
  financialId,
  fingerprintValue,
  idempotencyKey,
  previewCorrection,
  proposeCorrection,
} from './financial-corrections';
import {
  issueReceipt,
  receiptLinks,
  receiptSnapshot,
  receiptView,
} from './receipts';
import { renderReceiptPdf } from './receipt-pdf';
import {
  evidenceReviewInput,
  evidenceReviewView,
  recordEvidenceReview,
} from './financial-evidence';

const receipts = '/finance/receipts';
const corrections = '/finance/corrections';
const evidence = '/finance/evidence-reviews';
const pageSize = 25;
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const issueRequest = z
  .object({
    paymentId: financialId,
    tenantId: financialId,
    evidenceReviewId: financialId,
  })
  .strict();
export const financialDocumentsRouter = Router();
const signedIn = asyncHandler(authenticate);
const actor = (req: Request) => ({ id: req.user!.id, requestId: req.id });

financialDocumentsRouter.use(
  [receipts, corrections, evidence],
  (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  },
);

async function receiptScope(req: Request) {
  const id = req.user!.id;
  const access = await authorizationService.getUserPermissions(id);
  const admin = access.roles.includes(RoleName.ADMIN);
  if (
    !access.permissions.includes(Permission.RECEIPT_READ) ||
    (!admin && !access.roles.includes(RoleName.TENANT))
  )
    throw new ForbiddenError('Receipt access is outside your authorised scope');
  return {
    where: (admin
      ? {}
      : { tenant: { userId: id } }) satisfies Prisma.ReceiptWhereInput,
    showEvidence:
      admin && access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ),
  };
}

financialDocumentsRouter.post(
  receipts,
  signedIn,
  asyncHandler(async (req, res) => {
    const input = issueRequest.parse(req.body);
    const result = await issueReceipt(
      input.paymentId,
      input,
      idempotencyKey.parse(req.header('Idempotency-Key')),
      actor(req),
    );
    res.status(result.replayed ? 200 : 201).json(result);
  }),
);

financialDocumentsRouter.get(
  receipts,
  signedIn,
  asyncHandler(async (req, res) => {
    const { where, showEvidence } = await receiptScope(req);
    const { page, paymentId } = pageQuery
      .extend({ paymentId: financialId.optional() })
      .parse(req.query);
    const entries = await prisma.receipt.findMany({
      where: { ...where, ...(paymentId ? { paymentId } : {}) },
      include: receiptLinks,
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    res.json({
      page,
      hasMore: entries.length > pageSize,
      rows: entries
        .slice(0, pageSize)
        .map((row) => receiptView(row, showEvidence)),
    });
  }),
);

async function findReceipt(req: Request) {
  const { where, showEvidence } = await receiptScope(req);
  const row = await prisma.receipt.findFirst({
    where: { ...where, id: financialId.parse(req.params['id']) },
    include: receiptLinks,
  });
  if (!row) throw new NotFoundError('Receipt');
  return { row, showEvidence };
}

financialDocumentsRouter.get(
  receipts + '/:id',
  signedIn,
  asyncHandler(async (req, res) => {
    const { row, showEvidence } = await findReceipt(req);
    res.json(receiptView(row, showEvidence));
  }),
);

financialDocumentsRouter.get(
  receipts + '/:id/pdf',
  signedIn,
  asyncHandler(async (req, res) => {
    const { row } = await findReceipt(req);
    const snapshot = receiptSnapshot.parse(row.snapshot);
    const pdf = await renderReceiptPdf(
      snapshot,
      row.void
        ? {
            at: row.void.recordedAt.toISOString(),
            reference: row.void.reversal.reference,
          }
        : null,
    );
    res
      .attachment(row.number + (row.void ? '-void' : '') + '.pdf')
      .type('application/pdf')
      .send(pdf);
  }),
);

async function reviewAccess(req: Request) {
  const access = await authorizationService.getUserPermissions(req.user!.id);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(Permission.FINANCIAL_EVIDENCE_READ)
  )
    throw new ForbiddenError(
      'Financial evidence requires administrator permission',
    );
}

financialDocumentsRouter.post(
  corrections + '/preview',
  signedIn,
  asyncHandler(async (req, res) => {
    res.json(
      await previewCorrection(
        correctionInstructions.parse(req.body),
        actor(req),
      ),
    );
  }),
);

financialDocumentsRouter.post(
  corrections,
  signedIn,
  asyncHandler(async (req, res) => {
    const { instructions, fingerprint } = z
      .object({
        instructions: correctionInstructions,
        fingerprint: fingerprintValue,
      })
      .strict()
      .parse(req.body);
    const result = await proposeCorrection(
      instructions,
      fingerprint,
      idempotencyKey.parse(req.header('Idempotency-Key')),
      actor(req),
    );
    res.status(result.replayed ? 200 : 201).json(result);
  }),
);

financialDocumentsRouter.get(
  corrections,
  signedIn,
  asyncHandler(async (req, res) => {
    await reviewAccess(req);
    const { page, status } = pageQuery
      .extend({
        status: z
          .enum(['PENDING', 'EXECUTED', 'REJECTED', 'ALL'])
          .default('PENDING'),
      })
      .parse(req.query);
    const where: Prisma.FinancialCorrectionProposalWhereInput =
      status === 'PENDING'
        ? { decision: null }
        : status === 'REJECTED'
          ? { decision: { disposition: 'REJECTED' } }
          : status === 'EXECUTED'
            ? { decision: { execution: { isNot: null } } }
            : {};
    const entries = await prisma.financialCorrectionProposal.findMany({
      where,
      include: correctionLinks,
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    res.json({
      page,
      hasMore: entries.length > pageSize,
      rows: entries.slice(0, pageSize).map(correctionView),
    });
  }),
);

financialDocumentsRouter.get(
  corrections + '/:id',
  signedIn,
  asyncHandler(async (req, res) => {
    await reviewAccess(req);
    const proposal = await prisma.financialCorrectionProposal.findUnique({
      where: { id: financialId.parse(req.params['id']) },
      include: correctionLinks,
    });
    if (!proposal) throw new NotFoundError('Correction proposal');
    res.json(correctionView(proposal));
  }),
);

financialDocumentsRouter.post(
  corrections + '/:id/decision',
  signedIn,
  asyncHandler(async (req, res) => {
    const result = await decideCorrection(
      financialId.parse(req.params['id']),
      correctionDecision.parse(req.body),
      actor(req),
    );
    res.status(result.replayed ? 200 : 201).json(result);
  }),
);

financialDocumentsRouter.post(
  evidence,
  signedIn,
  asyncHandler(async (req, res) => {
    const row = await recordEvidenceReview(
      evidenceReviewInput.parse(req.body),
      actor(req),
    );
    res.status(201).json(row);
  }),
);

financialDocumentsRouter.get(
  evidence,
  signedIn,
  asyncHandler(async (req, res) => {
    await reviewAccess(req);
    const { page, paymentId } = pageQuery
      .extend({ paymentId: financialId.optional() })
      .parse(req.query);
    const rows = await prisma.financialEvidenceReview.findMany({
      ...(paymentId ? { where: { paymentId } } : {}),
      orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    res.json({
      page,
      hasMore: rows.length > pageSize,
      rows: rows.slice(0, pageSize).map(evidenceReviewView),
    });
  }),
);
