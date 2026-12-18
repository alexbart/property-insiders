import { randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const app = createApp();
const token = randomBytes(32).toString('hex');
const shortcode = '600996';
const callback = '/v1/api/webhooks/c2b/' + token;
const inbox = '/v1/api/finance/daraja-sandbox';

beforeEach(() => {
  vi.stubEnv('DARAJA_SANDBOX_ENABLED', 'true');
  vi.stubEnv('DARAJA_SANDBOX_SHORTCODE', shortcode);
  vi.stubEnv('DARAJA_SANDBOX_CALLBACK_TOKEN', token);
});
afterEach(() => vi.unstubAllEnvs());

const message = () => ({
  TransactionType: 'Pay Bill',
  TransID: randomBytes(5).toString('hex').toUpperCase(),
  TransTime: '20261217001530',
  TransAmount: '17.00',
  BusinessShortCode: shortcode,
  BillRefNumber: 'PI-SANDBOX-FIXTURE',
  MSISDN: '2547 ***** 126',
  FirstName: 'Synthetic Payer',
  OrgAccountBalance: '620.00',
});

async function account(name: 'ADMIN' | 'TENANT' = 'ADMIN') {
  const role = await prisma.role.upsert({
    where: { name },
    update: {},
    create: { name },
  });
  return prisma.user.create({
    data: {
      supabaseId: randomUUID(),
      email: randomUUID() + '@example.test',
      userRoles: { create: { roleId: role.id } },
    },
  });
}

it('gates both surfaces, rejects malformed or out-of-scope confirmations, and never echoes the callback token', async () => {
  const input = message();
  const post = (path = callback + '/confirmation') => request(app).post(path);
  vi.stubEnv('DARAJA_SANDBOX_ENABLED', 'false');
  await post().send(input).expect(404);
  await request(app).get(inbox).expect(404);
  vi.stubEnv('DARAJA_SANDBOX_ENABLED', 'true');
  vi.stubEnv('VERCEL', '1');
  await post().send(input).expect(404);
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CORS_ORIGIN', 'https://property-insiders.co.ke');
  await post().send(input).expect(404);
  vi.stubEnv('CORS_ORIGIN', 'https://staging.property-insiders.co.ke');
  for (const type of ['validation', 'confirmation']) {
    await post('/v1/api/webhooks/c2b/' + 'e'.repeat(64) + '/' + type)
      .send(input)
      .expect('Cache-Control', 'no-store')
      .expect(404);
  }
  const invalid = await post()
    .set('content-type', 'application/json')
    .send('{bad')
    .expect(400);
  expect(invalid.text).not.toContain(token);
  await post()
    .send({ ...input, BillRefNumber: 'x'.repeat(10000) })
    .expect(413);
  await post()
    .send({ ...input, TransTime: '20260230000000' })
    .expect(400);
  await post()
    .send({ ...input, TransTime: '20261217240000' })
    .expect(400);
  await post()
    .send({ ...input, TransAmount: '17.001' })
    .expect(400);
  await post()
    .send({ ...input, BusinessShortCode: '900999' })
    .expect(400);
  expect(
    await prisma.darajaSandboxReceipt.count({
      where: { transactionCode: input.TransID },
    }),
  ).toBe(0);
});

it('acknowledges valid validation without storing it, deduplicates concurrent confirms, and flags conflicting retries', async () => {
  const input = message();
  const confirm = () => request(app).post(callback + '/confirmation');
  await request(app)
    .post(callback + '/validation')
    .send(input)
    .expect('Cache-Control', 'no-store')
    .expect(200, {
      ResultCode: '0',
      ResultDesc: 'Accepted',
    });
  const rejected = await request(app)
    .post(callback + '/validation')
    .send({ BusinessShortCode: '900999' })
    .expect(200);
  expect(rejected.body.ResultCode).not.toBe('0');
  expect(
    await prisma.darajaSandboxReceipt.count({
      where: { transactionCode: input.TransID },
    }),
  ).toBe(0);
  const receipts = await Promise.all([
    confirm().send(input).expect('Cache-Control', 'no-store').expect(200),
    confirm()
      .send({ ...input, BusinessShortCode: Number(shortcode), TransAmount: 17 })
      .expect(200),
  ]);
  for (const receipt of receipts) expect(receipt.body.ResultCode).toBe('0');
  const where = { transactionCode: input.TransID };
  const first = await prisma.darajaSandboxReceipt.findFirstOrThrow({ where });
  expect(first.amountMinor).toBe(1700n);
  expect(first.transactionAt.toISOString()).toBe('2026-12-16T21:15:30.000Z');
  expect(first.conflictAt).toBeNull();
  await confirm()
    .send({ ...input, TransAmount: '25.00' })
    .expect(200);
  const rows = await prisma.darajaSandboxReceipt.findMany({ where });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.amountMinor).toBe(1700n);
  expect(rows[0]?.conflictAt).toBeInstanceOf(Date);
  expect(
    await prisma.externalPaymentTransaction.count({
      where: { normalizedCode: input.TransID },
    }),
  ).toBe(0);
});

it('keeps SMS support admin-only, validates the code and amount, and records it once in the audit trail', async () => {
  const [admin, tenant] = await Promise.all([account(), account('TENANT')]);
  const input = message();
  await request(app)
    .post(callback + '/confirmation')
    .send(input)
    .expect(200);
  const receipt = await prisma.darajaSandboxReceipt.findFirstOrThrow({
    where: { transactionCode: input.TransID },
  });
  const path = inbox + '/' + receipt.id;
  const sms =
    input.TransID +
    ' Confirmed. Ksh17.00 received. New M-PESA balance is Ksh98.50.';
  const attach = (id = admin.id) =>
    request(app)
      .post(path + '/sms')
      .set('x-test-user', id);
  await request(app).get(inbox).expect(401);
  await request(app).get(path).set('x-test-user', tenant.id).expect(403);
  await attach(tenant.id).send({ text: sms }).expect(403);
  await attach()
    .send({ text: 'WRONG1234 Confirmed. Ksh17.00 received.' })
    .expect(400);
  await attach()
    .send({ text: input.TransID + ' Confirmed. Ksh18.00 received.' })
    .expect(400);
  await attach()
    .send({ text: input.TransID + ' Confirmed. Ksh17.001 received.' })
    .expect(400);
  await attach().send({ text: sms }).expect(201, { created: true });
  await attach().send({ text: sms }).expect(200, { created: false });
  const list = await request(app)
    .get(inbox)
    .set('x-test-user', admin.id)
    .expect(200);
  expect(list.text).not.toContain(sms);
  expect(list.headers['cache-control']).toBe('no-store');
  const detail = await request(app)
    .get(path)
    .set('x-test-user', admin.id)
    .expect(200);
  expect(detail.body).toMatchObject({
    transactionCode: input.TransID,
    amount: '17.00',
    sms: [{ text: sms }],
  });
  expect(detail.text).not.toContain('Synthetic Payer');
  expect(
    await prisma.auditLog.count({
      where: {
        entityId: receipt.id,
        action: 'DARAJA_SANDBOX_SMS_ATTACHED',
        userId: admin.id,
      },
    }),
  ).toBe(1);
  expect(
    await prisma.externalPaymentTransaction.count({
      where: { normalizedCode: input.TransID },
    }),
  ).toBe(0);
});

it('matches the unit account on the Nairobi transaction date and compares payer details without posting a payment', async () => {
  const admin = await account();
  const tag = randomBytes(4).toString('hex');
  const property = await prisma.property.create({
    data: { name: 'PL.NO. 4 CBD TEST ' + tag, reference: 'P-' + tag, type: 'APARTMENT' },
  });
  const unit = await prisma.unit.create({
    data: { propertyId: property.id, reference: 'PL.NO.4 TEST ' + tag + '/1', unitType: 'BEDSITTER', monthlyRent: '4000' },
  });
  const tenant = await prisma.tenant.create({
    data: { reference: 'T-' + tag, firstName: 'Synthetic', lastName: 'Tenant', phoneNumber: '0700015901' },
  });
  const lease = await prisma.lease.create({
    data: {
      reference: 'L-' + tag, tenantId: tenant.id, unitId: unit.id, leaseType: 'PERIODIC',
      status: 'ACTIVE', startDate: new Date('2026-12-17'), activatedAt: new Date('2026-12-16T20:00:00Z'),
      monthlyRent: '4000', depositAmount: '0', rentDueDay: 1,
    },
  });
  const input = { ...message(), BillRefNumber: property.name + '/1', MSISDN: '254700015901', FirstName: 'Tenant', LastName: 'Synthetic' };
  const confirm = (data: typeof input) => request(app).post(callback + '/confirmation').send(data).expect(200);
  await Promise.all([confirm(input), confirm(input)]);
  const receipts = await prisma.darajaSandboxReceipt.findMany({ where: { transactionCode: input.TransID } });
  expect(receipts).toHaveLength(1);
  const detail = (id: string) => request(app).get(inbox + '/' + id).set('x-test-user', admin.id).expect(200);
  const matched = await detail(receipts[0]!.id);
  expect(matched.body).toMatchObject({
    matchStatus: 'MATCHED', suggestedLease: { id: lease.id }, phoneMatches: true, nameMatches: true, existingCapture: null,
  });
  expect(matched.body).not.toHaveProperty('payerPhone');
  expect(matched.body).not.toHaveProperty('payerName');
  const thirdParty = { ...input, TransID: message().TransID, MSISDN: '254700015902', FirstName: 'Other', LastName: 'Payer' };
  await confirm(thirdParty);
  const other = await prisma.darajaSandboxReceipt.findFirstOrThrow({ where: { transactionCode: thirdParty.TransID } });
  expect((await detail(other.id)).body).toMatchObject({ phoneMatches: false, nameMatches: false });
  await confirm({ ...input, MSISDN: '254700015902' });
  expect((await detail(receipts[0]!.id)).body).toMatchObject({ matchStatus: 'CONFLICT', suggestedLease: null });
  expect(await prisma.externalPaymentTransaction.count({
    where: { normalizedCode: { in: [input.TransID, thirdParty.TransID] } },
  })).toBe(0);
});

it('links verified evidence or creates one pending capture and requires independent confirmation', async () => {
  const [preparer, reviewer] = await Promise.all([account(), account()]);
  vi.stubEnv('CORS_ORIGIN', 'https://staging.property-insiders.co.ke');
  vi.stubEnv('MPESA_PAYBILL_NUMBER', shortcode);
  const input = message();
  const deliver = (data: ReturnType<typeof message>) => request(app).post(callback + '/confirmation').send(data).expect(200);
  const api = '/v1/api/finance/payment-captures';
  async function receiptFor(data: ReturnType<typeof message>) {
    await deliver(data);
    return prisma.darajaSandboxReceipt.findFirstOrThrow({ where: { transactionCode: data.TransID } });
  }
  const receipt = await receiptFor(input);
  const link = (id: string) => request(app).post(inbox + '/' + id + '/capture')
    .set('x-test-user', preparer.id).send({ statementVerified: true, verificationRef: 'SYNTHETIC-STATEMENT' });
  vi.stubEnv('DARAJA_SANDBOX_CAPTURE_ENABLED', 'false');
  await link(receipt.id).expect(404);
  vi.stubEnv('DARAJA_SANDBOX_CAPTURE_ENABLED', 'true');
  const results = await Promise.all([link(receipt.id), link(receipt.id)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(results[0]!.body.id).toBe(results[1]!.body.id);
  const paymentId = String(results[0]!.body.id);
  expect(results[0]!.body.status).toBe('PENDING_CONFIRMATION');
  const confirm = (id: string, actor: string) => request(app).post(api + '/' + id + '/confirm')
    .set('x-test-user', actor).send({ verified: true });
  await confirm(paymentId, preparer.id).expect(403);
  await confirm(paymentId, reviewer.id).expect(200);
  expect(await prisma.payment.findUnique({ where: { id: paymentId } }))
    .toMatchObject({ status: 'CONFIRMED', confirmedBy: reviewer.id });
  expect(await prisma.paymentAllocation.count({ where: { paymentId } })).toBe(0);
  const existingInput = message();
  const existing = await receiptFor(existingInput);
  const manual = await request(app).post(api).set('x-test-user', reviewer.id)
    .set('idempotency-key', randomUUID()).send({
      code: existingInput.TransID, amount: '17.00',
      transactionAt: existing.transactionAt.toISOString(), accountReference: existingInput.BillRefNumber,
    }).expect(201);
  const linked = await link(existing.id).expect(200);
  expect(linked.body.id).toBe(manual.body.id);
  await confirm(String(manual.body.id), preparer.id).expect(403);
  await deliver({ ...existingInput, TransAmount: '18.00' });
  const selected = await prisma.darajaSandboxReceipt.findUniqueOrThrow({ where: { id: existing.id } });
  expect(selected.conflictAt).not.toBeNull();
  const independent = await account();
  await confirm(String(manual.body.id), independent.id).expect(409);
  const raceInput = message();
  const raceReceipt = await receiptFor(raceInput);
  const [manualRace, evidenceRace] = await Promise.all([
    request(app).post(api).set('x-test-user', reviewer.id)
      .set('idempotency-key', randomUUID()).send({
        code: raceInput.TransID, amount: '17.00',
        transactionAt: raceReceipt.transactionAt.toISOString(), accountReference: raceInput.BillRefNumber,
      }),
    link(raceReceipt.id),
  ]);
  expect([[201, 200], [409, 201]]).toContainEqual([manualRace.status, evidenceRace.status]);
  expect(await prisma.payment.count({
    where: { externalTransaction: { normalizedCode: raceInput.TransID } },
  })).toBe(1);
  expect(await prisma.auditLog.count({ where: { action: 'DARAJA_SANDBOX_RECEIPT_LINKED', entityId: paymentId } })).toBe(1);
});
