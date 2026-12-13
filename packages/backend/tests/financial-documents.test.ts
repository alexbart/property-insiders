import { readPdf } from './pdf-response';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  allocate,
  capturePayment,
  confirmPayment,
  postPenalty,
  postRent,
} from '../src/modules/finance/finance-posting';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
afterEach(() => vi.restoreAllMocks());
const app = createApp();
const receipts = '/v1/api/finance/receipts';
const corrections = '/v1/api/finance/corrections';
const key = () => randomUUID();
const mpesa = () => randomUUID().replace(/-/g, '').slice(0, 12);
const send = (
  path: string,
  actorId: string,
  body: object,
  idempotency = key(),
) =>
  request(app)
    .post(path)
    .set('x-test-user', actorId)
    .set('Idempotency-Key', idempotency)
    .send(body);
const get = (path: string, actorId: string) =>
  request(app).get(path).set('x-test-user', actorId);

async function user(name: string) {
  const role = await prisma.role.upsert({
    where: { name },
    create: { name },
    update: {},
  });
  return prisma.user.create({
    data: {
      email: key() + '@example.test',
      supabaseId: key(),
      userRoles: { create: { roleId: role.id } },
    },
  });
}

async function fixture() {
  const original = await user('ADMIN');
  const maker = await user('ADMIN');
  const checker = await user('ADMIN');
  const tenantUser = await user('TENANT');
  const outsider = await user('TENANT');
  const actor = { id: original.id, requestId: key() };
  const reference = key();
  const property = await prisma.property.create({
    data: { reference, name: 'Receipt property' },
  });
  const unit = await prisma.unit.create({
    data: {
      reference,
      propertyId: property.id,
      unitType: 'ONE_BEDROOM',
      monthlyRent: '100.00',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference,
      firstName: 'Sample',
      lastName: 'Tenant',
      phoneNumber: '+254700000000',
      userId: tenantUser.id,
    },
  });
  const order = await prisma.lease.create({
    data: {
      reference,
      unitId: unit.id,
      tenantId: tenant.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      startDate: new Date('2024-01-01'),
      activatedAt: new Date(),
      monthlyRent: '100.00',
      depositAmount: '0.00',
      rentDueDay: 1,
    },
  });
  let month = 0;
  const rent = async () => {
    const monthKey = '2024-' + String(++month).padStart(2, '0');
    return postRent(
      {
        leaseId: order.id,
        amountMinor: 10000n,
        periodStart: monthKey + '-01',
        periodEnd: monthKey + '-28',
        dueDate: monthKey + '-05',
      },
      actor,
    );
  };
  const capture = (amount = 10000n) =>
    capturePayment(
      {
        method: 'MPESA',
        code: mpesa(),
        amountMinor: amount,
        transactionAt: new Date(Date.now() - 86_400_000),
        suggestedTenantId: tenant.id,
      },
      actor,
    );
  const attributionIds = new Map<string, string>();
  const reviewAttribution = async (
    paymentId: string,
    tenantId = tenant.id,
    documentReference = key(),
    outcome = 'VERIFIED',
    reuseReason?: string,
  ) => {
    const response = await send(
      '/v1/api/finance/evidence-reviews',
      checker.id,
      {
        kind: 'ATTRIBUTION',
        paymentId,
        tenantId,
        documentReference,
        outcome,
        method: 'MANUAL_DOCUMENT_REVIEW',
        findings:
          'Independent transaction record and tenant confirmation checked',
        ...(reuseReason ? { reuseReason } : {}),
      },
    );
    if (response.status === 201 && outcome === 'VERIFIED')
      attributionIds.set(paymentId + tenantId, response.body.id);
    return response;
  };
  const payment = async (amount?: bigint) => {
    const result = await confirmPayment((await capture(amount)).id, {
      id: maker.id,
      requestId: key(),
    });
    expect((await reviewAttribution(result.id)).status).toBe(201);
    return result;
  };
  const issue = (
    paymentId: string,
    idempotency = key(),
    tenantId = tenant.id,
    reviewId?: string,
  ) =>
    send(
      receipts,
      maker.id,
      {
        paymentId,
        tenantId,
        evidenceReviewId:
          reviewId ??
          attributionIds.get(paymentId + tenantId) ??
          'unknown-review',
      },
      idempotency,
    );
  const providerReview = (
    paymentId: string,
    kind: string,
    event: { transactionCode: string; amount: string; occurredAt: string },
    outcome = 'VERIFIED',
    reviewer = checker.id,
  ) =>
    send('/v1/api/finance/evidence-reviews', reviewer, {
      kind,
      paymentId,
      outcome,
      method: 'MANUAL_PROVIDER_PORTAL_REVIEW',
      documentReference: key(),
      findings: 'Completed provider event independently checked',
      provider: 'MPESA',
      eventReference: event.transactionCode,
      eventAmount: event.amount,
      eventAt: event.occurredAt,
    });
  const propose = async (instructions: object, idempotency = key()) => {
    const preview = (
      await send(corrections + '/preview', maker.id, instructions).expect(200)
    ).body;
    const proposal = (
      await send(
        corrections,
        maker.id,
        { instructions, fingerprint: preview.fingerprint },
        idempotency,
      ).expect(201)
    ).body.proposal;
    return { ...proposal, preview: preview.amounts };
  };
  const decide = (
    proposal: { id: string; fingerprint: string },
    actorId = checker.id,
    disposition = 'APPROVED',
  ) =>
    send(corrections + '/' + proposal.id + '/decision', actorId, {
      disposition,
      reason: 'Reviewed verified source evidence',
      verified: true,
      fingerprint: proposal.fingerprint,
    });
  return {
    actor,
    original,
    maker,
    checker,
    tenantUser,
    outsider,
    tenant,
    rent,
    capture,
    payment,
    issue,
    reviewAttribution,
    providerReview,
    propose,
    decide,
    order,
  };
}

function pdf(id: string, actorId: string) {
  return readPdf(get(receipts + '/' + id + '/pdf', actorId));
}

it('watermarks receipt downloads only in hosted or isolated local UAT', async () => {
  const f = await fixture();
  const payment = await f.payment();
  const { receipt } = (await f.issue(payment.id).expect(201)).body;
  const watermark = 'UAT - SIMULATED RECEIPT';
  const extractLines = (body: Buffer) =>
    Array.from(body.toString('latin1').matchAll(/\[([^\]]*)\] TJ/g), ([, line]) =>
      Array.from((line ?? '').matchAll(/<([0-9a-f]+)>/gi), ([, hex]) =>
        Buffer.from(hex ?? '', 'hex').toString('latin1'),
      ).join(''),
    );

  try {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('UAT_MODE', 'true');
    vi.stubEnv('VITE_HOSTED_UAT', 'false');
    const live = await pdf(receipt.id, f.tenantUser.id).expect(200);
    expect(extractLines(live.body as Buffer)).not.toContain(watermark);

    vi.stubEnv('VITE_HOSTED_UAT', 'true');
    const hosted = await pdf(receipt.id, f.tenantUser.id).expect(200);
    expect(extractLines(hosted.body as Buffer)).toContain(watermark);

    vi.stubEnv('VITE_HOSTED_UAT', 'false');
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VERCEL', '');
    const local = await pdf(receipt.id, f.tenantUser.id).expect(200);
    expect(extractLines(local.body as Buffer)).toContain(watermark);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('issues one immutable annual receipt for verified unallocated funds and restricts copies by tenant', async () => {
  const f = await fixture();
  const pending = await f.capture();
  await f.issue(pending.id).expect(409);
  const payment = await f.payment();
  await send(receipts, f.maker.id, {
    paymentId: payment.id,
    verificationEvidence: 'evidence',
    verified: true,
  }).expect(400);
  const sameKey = key();
  const outcomes = await Promise.all([
    f.issue(payment.id, sameKey),
    f.issue(payment.id, sameKey),
  ]);
  expect(outcomes.map((v) => v.status).sort()).toEqual([200, 201]);
  const { receipt } = outcomes[0]!.body;
  expect(receipt).toMatchObject({
    status: 'ISSUED',
    amount: '100.00',
    unallocated: '100.00',
    allocatedToRent: '0.00',
    tenantName: 'Sample Tenant',
    evidenceVerification: 'DOCUMENTED_MANUAL_REVIEW',
  });
  expect(receipt.number).toMatch(/^RCT-\d{4}-\d{6}$/);
  const second = await f.payment();
  await f.issue(second.id, sameKey).expect(409);
  const [a, b] = await Promise.all([
    f.issue(second.id),
    f.payment().then((other) => f.issue(other.id)),
  ]);
  expect([a.status, b.status]).toEqual([201, 201]);
  expect(
    new Set([receipt.number, a.body.receipt.number, b.body.receipt.number])
      .size,
  ).toBe(3);

  const firstPdf = await pdf(receipt.id, f.tenantUser.id)
    .expect(200)
    .expect('Content-Type', /application\/pdf/);
  expect(firstPdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  await prisma.tenant.update({
    where: { id: f.tenant.id },
    data: { firstName: 'Changed' },
  });
  expect((await pdf(receipt.id, f.tenantUser.id).expect(200)).body).toEqual(
    firstPdf.body,
  );
  const own = await get(receipts + '/' + receipt.id, f.tenantUser.id).expect(
    200,
  );
  expect(own.body.tenantName).toBe('Sample Tenant');
  expect(own.body.verificationEvidence).toBeUndefined();
  await get(receipts + '/' + receipt.id + '/pdf', f.outsider.id).expect(404);
  for (const role of ['PROPERTY_MANAGER', 'LANDLORD'])
    await get(receipts, (await user(role)).id).expect(403);
  await expect(
    prisma.receipt.update({
      where: { id: receipt.id },
      data: { snapshot: {} },
    }),
  ).rejects.toThrow();
}, 20000);

it('keeps an allocation-only receipt valid, then atomically records a full refund and receipt void', async () => {
  const f = await fixture();
  const first = await f.rent();
  const second = await f.rent();
  const payment = await f.payment();
  const action = await allocate(
    payment.id,
    { rentChargeId: first.id },
    3000n,
    f.actor,
  );
  await allocate(payment.id, { rentChargeId: second.id }, 2000n, f.actor);
  const outsiderTenant = await prisma.tenant.create({
    data: {
      reference: key(),
      firstName: 'Another',
      lastName: 'Tenant',
      phoneNumber: '+254700000002',
      userId: f.outsider.id,
    },
  });
  await f.issue(payment.id, key(), outsiderTenant.id).expect(409);
  const reviewPath = '/v1/api/finance/payment-performance/reviews/' + first.id;
  await send(reviewPath, f.checker.id, {
    status: 'UNDER_REVIEW',
    note: 'Attribution dispute',
  }).expect(201);
  await f.issue(payment.id).expect(409);
  await send(reviewPath, f.checker.id, {
    status: 'RESOLVED',
    note: 'Attribution confirmed',
  }).expect(201);
  const { receipt } = (await f.issue(payment.id).expect(201)).body;
  const reversal = await f.propose({
    kind: 'ALLOCATION_REVERSAL',
    targetId: action.id,
    reason: 'Wrong obligation',
    evidenceReference: 'approval-file',
  });
  expect(reversal.preview).toMatchObject({
    returnedUnallocated: '30.00',
    unallocatedAfter: '80.00',
    voidsReceipt: null,
  });
  await f.decide(reversal, f.maker.id).expect(403);
  await f.decide(reversal, f.original.id).expect(403);
  const reversed = await Promise.all([f.decide(reversal), f.decide(reversal)]);
  expect(reversed.map((v) => v.status).sort()).toEqual([200, 201]);
  expect((await get(receipts + '/' + receipt.id, f.maker.id)).body.status).toBe(
    'ISSUED',
  );

  const instructions = {
    kind: 'PAYMENT_REVERSAL',
    targetId: payment.id,
    reversalKind: 'REFUND',
    reason: 'Verified completed refund',
    evidenceReference: 'provider-statement-2',
    external: {
      transactionCode: mpesa(),
      amount: '100',
      occurredAt: new Date().toISOString(),
    },
  };
  await send(corrections + '/preview', f.maker.id, {
    ...instructions,
    external: { ...instructions.external, amount: '90' },
  }).expect(400);
  await send(corrections + '/preview', f.maker.id, instructions).expect(409);
  const incomplete = await f
    .providerReview(payment.id, 'REFUND', instructions.external, 'INCOMPLETE')
    .expect(201);
  await send(corrections + '/preview', f.maker.id, {
    ...instructions,
    external: {
      ...instructions.external,
      evidenceReviewId: incomplete.body.id,
    },
  }).expect(409);
  const ownProof = await f
    .providerReview(
      payment.id,
      'REFUND',
      instructions.external,
      'VERIFIED',
      f.maker.id,
    )
    .expect(201);
  await send(corrections + '/preview', f.maker.id, {
    ...instructions,
    external: { ...instructions.external, evidenceReviewId: ownProof.body.id },
  }).expect(403);
  const proof = await f
    .providerReview(payment.id, 'REFUND', instructions.external)
    .expect(201);
  const reviewed = {
    ...instructions,
    external: { ...instructions.external, evidenceReviewId: proof.body.id },
  };
  const superseded = await f.propose(reviewed);
  await f
    .providerReview(payment.id, 'REFUND', instructions.external, 'DISPUTED')
    .expect(201);
  await f.decide(superseded).expect(409);
  const fresh = await f
    .providerReview(payment.id, 'REFUND', instructions.external)
    .expect(201);
  const refund = await f.propose({
    ...instructions,
    external: { ...instructions.external, evidenceReviewId: fresh.body.id },
  });
  expect(refund.preview.voidsReceipt).toBe(receipt.number);
  const originalAudit = auditService.logInTransaction.bind(auditService);
  const spy = vi
    .spyOn(auditService, 'logInTransaction')
    .mockImplementation((tx, entry) =>
      entry.action === 'RECEIPT_VOIDED'
        ? Promise.reject(new Error('void audit failed'))
        : originalAudit(tx, entry),
    );
  await f.decide(refund).expect(500);
  spy.mockRestore();
  expect(
    await prisma.receiptVoid.count({ where: { receiptId: receipt.id } }),
  ).toBe(0);
  expect(
    await prisma.financialCorrectionDecision.count({
      where: { proposalId: refund.id },
    }),
  ).toBe(0);
  expect(
    (await prisma.payment.findUnique({ where: { id: payment.id } }))?.status,
  ).toBe('CONFIRMED');
  const before = new Date().toISOString();
  await f.decide(refund).expect(201);
  const current = (
    await get(receipts + '/' + receipt.id, f.tenantUser.id).expect(200)
  ).body;
  expect(current).toMatchObject({
    status: 'VOID',
    amount: '100.00',
    void: { kind: 'REFUND' },
  });
  expect(current.void.reference).toMatch(/^REV-/);
  await pdf(receipt.id, f.tenantUser.id)
    .expect(200)
    .expect('Content-Disposition', new RegExp(receipt.number + '-void'));
  const paymentView = get(
    '/v1/api/finance/payments/' + payment.id,
    f.checker.id,
  );
  expect(
    (await paymentView.query({ recordedThrough: before }).expect(200)).body
      .netRecognisedAmount,
  ).toBe('100.00');
  expect(
    (
      await get('/v1/api/finance/payments/' + payment.id, f.checker.id).expect(
        200,
      )
    ).body.netRecognisedAmount,
  ).toBe('0.00');
  const other = await f.payment();
  await f.providerReview(other.id, 'REFUND', instructions.external).expect(409);
  await send(corrections + '/preview', f.maker.id, {
    ...reviewed,
    targetId: other.id,
  }).expect(409);
  const event = { ...instructions.external, transactionCode: mpesa() };
  const providerProof = await f
    .providerReview(other.id, 'EXTERNAL_REVERSAL', event)
    .expect(201);
  const providerReversal = await f.propose({
    ...instructions,
    targetId: other.id,
    reversalKind: 'EXTERNAL_REVERSAL',
    external: { ...event, evidenceReviewId: providerProof.body.id },
  });
  await f.decide(providerReversal).expect(201);
  expect(
    await prisma.reversal.findUnique({ where: { paymentId: other.id } }),
  ).toMatchObject({ kind: 'EXTERNAL_REVERSAL', amountMinor: 10000n });
}, 25000);

it('executes a confirmed correction only after independent approval and issues a linked replacement receipt', async () => {
  const f = await fixture();
  const payment = await f.payment();
  const original = (await f.issue(payment.id).expect(201)).body.receipt;
  const existing = await prisma.externalPaymentTransaction.findUniqueOrThrow({
    where: { id: payment.externalTransactionId! },
  });
  const proposal = await f.propose({
    kind: 'PAYMENT_CORRECTION',
    targetId: payment.id,
    amount: '95',
    transactionCode: existing.normalizedCode,
    transactionAt: payment.transactionAt.toISOString(),
    reason: 'Correct authorised amount',
    evidenceReference: 'provider-proof',
  });
  expect(
    (await prisma.payment.findUnique({ where: { id: payment.id } }))?.status,
  ).toBe('CONFIRMED');
  await f.decide(proposal, f.original.id).expect(403);
  const execution = await f.decide(proposal).expect(201);
  const result = execution.body.proposal.decision.execution.result;
  expect(execution.body.proposal.status).toBe('EXECUTED');
  expect((await f.reviewAttribution(result.entityId)).status).toBe(201);
  const replacement = (await f.issue(result.entityId).expect(201)).body.receipt;
  expect(replacement).toMatchObject({
    amount: '95.00',
    unallocated: '95.00',
    replacesNumber: original.number,
  });
  expect(replacement.number).not.toBe(original.number);
  expect(
    (await get(receipts + '/' + original.id, f.maker.id)).body.replacement
      .number,
  ).toBe(replacement.number);
}, 20000);

it('rejects stale and over-allocating credits, and maintains penalty gross cap through adjustment correction', async () => {
  const f = await fixture();
  const charge = await f.rent();
  const adjust = {
    kind: 'ADJUSTMENT',
    targetId: charge.id,
    targetType: 'RENT',
    direction: 'CREDIT',
    amount: '60',
    reason: 'Verified credit',
    evidenceReference: 'credit-file',
  };
  const proposed = await f.propose(adjust);
  const payment = await f.payment();
  await allocate(payment.id, { rentChargeId: charge.id }, 7000n, f.actor);
  await f.decide(proposed).expect(409);
  await send(corrections + '/preview', f.maker.id, adjust).expect(409);
  expect(
    await prisma.financialAdjustment.count({
      where: { rentChargeId: charge.id },
    }),
  ).toBe(0);

  const penalty = await postPenalty(
    {
      rentChargeId: charge.id,
      principalMinor: 3000n,
      amountMinor: 90n,
      rate: '0.03',
      policyVersion: 'fixture',
    },
    f.actor,
  );
  const waiver = {
    ...adjust,
    targetId: penalty.id,
    targetType: 'PENALTY',
    amount: '0.90',
  };
  const waiverPlan = await f.propose(waiver);
  await f.decide(waiverPlan, f.original.id).expect(403);
  const result = (await f.decide(waiverPlan).expect(201)).body.proposal.decision
    .execution.result;
  expect(
    await prisma.penaltyEntry.aggregate({
      where: { rentChargeId: charge.id },
      _sum: { amountMinor: true },
    }),
  ).toMatchObject({ _sum: { amountMinor: 90n } });
  const adjustmentOptions = '/v1/api/finance/ledger?kind=ADJUSTMENT&obligationId=';
  const eligible = await get(adjustmentOptions + penalty.id, f.maker.id).expect(200);
  expect(eligible.body.rows).toEqual([expect.objectContaining({ id: result.entityId })]);
  const unrelated = await get(adjustmentOptions + charge.id, f.maker.id).expect(200);
  expect(unrelated.body.rows).toEqual([]);
  const restore = await f.propose({
    ...waiver,
    direction: 'DEBIT',
    correctsId: result.entityId,
  });
  await f.decide(restore).expect(403);
  await f.decide(restore, f.original.id).expect(201);
  expect(
    await prisma.financialAdjustment.count({
      where: { penaltyEntryId: penalty.id },
    }),
  ).toBe(2);
}, 20000);

it('keeps replacement receipt links inside each tenant scope when attribution changes', async () => {
  const f = await fixture();
  const payment = await f.payment();
  const original = (await f.issue(payment.id).expect(201)).body.receipt;
  const provider = await prisma.externalPaymentTransaction.findUniqueOrThrow({
    where: { id: payment.externalTransactionId! },
  });
  const correction = await f.propose({
    kind: 'PAYMENT_CORRECTION',
    targetId: payment.id,
    amount: '100',
    transactionCode: provider.normalizedCode,
    transactionAt: payment.transactionAt.toISOString(),
    reason: 'Correct independently verified attribution',
    evidenceReference: 'provider-proof',
  });
  const { entityId } = (await f.decide(correction).expect(201)).body.proposal
    .decision.execution.result;
  const owner = await prisma.tenant.create({
    data: {
      reference: key(),
      firstName: 'Other',
      lastName: 'Tenant',
      phoneNumber: '+254700000001',
      userId: f.outsider.id,
    },
  });
  expect((await f.reviewAttribution(entityId, owner.id)).status).toBe(201);
  const replacement = (await f.issue(entityId, key(), owner.id).expect(201))
    .body.receipt;
  expect(replacement.replacesNumber).toBe(original.number);
  expect(
    (await get(receipts + '/' + original.id, f.tenantUser.id).expect(200)).body
      .replacement,
  ).toBeNull();
  expect(
    (await get(receipts + '/' + replacement.id, f.outsider.id).expect(200)).body
      .replacesNumber,
  ).toBeNull();
});

it('binds documented attribution to payment and tenant, preserves disputes and requires reasons for reuse', async () => {
  const f = await fixture();
  const one = await f.payment();
  const two = await f.payment();
  const other = await prisma.tenant.create({
    data: {
      reference: key(),
      firstName: 'Other',
      lastName: 'Party',
      phoneNumber: '+254700000007',
      userId: f.outsider.id,
    },
  });
  const review = await f.reviewAttribution(
    one.id,
    f.tenant.id,
    'document-example',
  );
  expect(review.status).toBe(201);
  expect(review.body).toMatchObject({
    paymentId: one.id,
    tenantId: f.tenant.id,
    reviewerId: f.checker.id,
    outcome: 'VERIFIED',
  });
  await f.issue(one.id, key(), other.id, review.body.id).expect(409);
  await f.issue(two.id, key(), f.tenant.id, review.body.id).expect(409);
  expect(
    (await f.reviewAttribution(two.id, f.tenant.id, 'DOCUMENT-EXAMPLE')).status,
  ).toBe(409);
  expect(
    (
      await f.reviewAttribution(
        two.id,
        f.tenant.id,
        'document-example',
        'VERIFIED',
        'Statement lists both payments',
      )
    ).status,
  ).toBe(201);

  expect(
    (await f.reviewAttribution(one.id, other.id, key(), 'VERIFIED')).status,
  ).toBe(201);
  await f.issue(one.id).expect(409);
  expect(
    (await f.reviewAttribution(one.id, other.id, key(), 'DISPUTED')).status,
  ).toBe(201);
  await f.issue(one.id).expect(409);
  expect(
    (await f.reviewAttribution(one.id, other.id, key(), 'REJECTED')).status,
  ).toBe(201);
  const receipt = (await f.issue(one.id).expect(201)).body.receipt;
  expect(receipt.evidenceReviewId).toBe(review.body.id);
  expect(
    await prisma.financialEvidenceReview.count({
      where: { paymentId: one.id, tenantId: other.id },
    }),
  ).toBe(3);
  await get('/v1/api/finance/evidence-reviews', f.tenantUser.id).expect(403);
  expect(
    (await get(receipts + '/' + receipt.id, f.tenantUser.id).expect(200)).body
      .evidenceReviewId,
  ).toBeUndefined();
  await get(receipts + '/' + receipt.id, f.outsider.id).expect(404);
  expect(
    (await prisma.payment.findUniqueOrThrow({ where: { id: one.id } }))
      .amountMinor,
  ).toBe(10000n);
  expect(await prisma.reversal.count({ where: { paymentId: one.id } })).toBe(0);
}, 20000);
