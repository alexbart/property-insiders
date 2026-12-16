import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
const api = request(createApp());
const orders = '/v1/api/operations/work-orders';
const assignments = '/v1/api/admin/property-management-assignments';
const timestamp = (offset = 0) =>
  new Date(Date.now() + offset * 60_000).toISOString();
async function account(name: string) {
  const id = randomUUID();
  const role = await prisma.role.upsert({
    where: { name },
    create: { name },
    update: {},
  });
  return prisma.user.create({
    data: {
      id,
      supabaseId: id,
      email: id + '@example.test',
      userRoles: { create: { roleId: role.id } },
    },
  });
}
async function fixture() {
  const staff = await account('ADMIN');
  const manager = await account('PROPERTY_MANAGER');
  const caretaker = await account('CARETAKER');
  const resident = await account('TENANT');
  const property = await prisma.property.create({
    data: { reference: randomUUID(), name: 'Operations test' },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      unitType: 'ONE_BEDROOM',
      reference: randomUUID(),
      monthlyRent: '100',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      userId: resident.id,
      firstName: 'Private',
      lastName: 'Resident',
      reference: randomUUID(),
      phoneNumber: '+254700000123',
    },
  });
  const lease = await prisma.lease.create({
    data: {
      tenantId: tenant.id,
      unitId: unit.id,
      leaseType: 'PERIODIC',
      reference: randomUUID(),
      startDate: new Date('2026-01-01'),
      monthlyRent: '100',
      rentDueDay: 1,
      depositAmount: '0',
    },
  });
  const source = await prisma.maintenanceRequest.create({
    data: {
      tenantId: tenant.id,
      submitterId: resident.id,
      leaseId: lease.id,
      unitId: unit.id,
      propertyId: property.id,
      bindingRevision: 0,
      identityRevision: 0,
      submissionKey: randomUUID(),
      fingerprint: randomUUID(),
      title: 'Private title',
      description: 'Sensitive tenant report',
      category: 'PLUMBING',
      status: 'READY_FOR_WORK_ORDER',
      revision: 3,
      episode: {},
    },
  });
  const approve = (
    userId = caretaker.id,
    staffRole = 'CARETAKER',
    capabilities = ['READ', 'EXECUTE'],
    extra = {},
  ) =>
    api
      .post(assignments)
      .set('x-test-user', staff.id)
      .send({
        userId,
        propertyId: property.id,
        staffRole,
        capabilities,
        startsAt: timestamp(-10),
        endsAt: timestamp(120),
        evidenceReference: 'private approval reference',
        ...extra,
      });
  const convert = (actor = staff.id, revision = 3) =>
    api
      .post(orders + '/convert')
      .set('x-test-user', actor)
      .send({
        requestId: source.id,
        expectedRevision: revision,
        brief: 'Inspect the isolation valve',
      });
  return {
    staff,
    manager,
    caretaker,
    resident,
    property,
    unit,
    source,
    approve,
    convert,
  };
}
const action = (orderId: string, actor: string, payload: object) =>
  api
    .post(orders + '/' + orderId + '/actions')
    .set('x-test-user', actor)
    .send(payload);

it('enforces verified half-open assignments, prevents identity restoration and preserves revocation history', async () => {
  const f = await fixture();
  const created = (await f.approve().expect(201)).body;
  await f.approve().expect(409);
  await expect(
    prisma.propertyManagementAssignment.create({
      data: {
        userId: created.userId,
        propertyId: created.propertyId,
        approvedById: f.staff.id,
        staffRole: 'CARETAKER',
        capabilities: ['READ'],
        identityRevision: 0,
        startsAt: created.startsAt,
        endsAt: created.endsAt,
        evidenceReference: 'Direct overlap',
      },
    }),
  ).rejects.toThrow();
  await f
    .approve(f.caretaker.id, 'CARETAKER', ['READ', 'EXECUTE'], {
      startsAt: created.endsAt,
      endsAt: timestamp(180),
    })
    .expect(201);
  await f
    .approve(f.caretaker.id, 'CARETAKER', ['READ'], {
      startsAt: timestamp(-60),
      endsAt: timestamp(-1),
    })
    .expect(409);
  const manager = (
    await f.approve(f.manager.id, 'PROPERTY_MANAGER', ['READ']).expect(201)
  ).body;
  const order = (await f.convert().expect(201)).body;
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.manager.id)
    .expect(200);
  await prisma.user.update({
    where: { id: f.manager.id },
    data: { supabaseId: randomUUID() },
  });
  await prisma.user.update({
    where: { id: f.manager.id },
    data: { supabaseId: f.manager.id },
  });
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.manager.id)
    .expect(404);
  const replacement = (
    await f
      .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ'], {
        supersedesId: manager.id,
      })
      .expect(201)
  ).body;
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.manager.id)
    .expect(200);
  await api
    .post(assignments + '/' + replacement.id + '/revoke')
    .set('x-test-user', f.staff.id)
    .send({ reason: 'Revoked' })
    .expect(204);
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.manager.id)
    .expect(404);
  const events = (
    await api
      .get(assignments + '/' + replacement.id + '/history')
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body.items;
  expect(events.map((event: { kind: string }) => event.kind)).toEqual([
    'APPROVED',
    'REVOKED',
  ]);
  await expect(
    prisma.propertyManagementAssignmentEvent.delete({
      where: { id: events[0].id },
    }),
  ).rejects.toThrow();
});

it('limits work visibility by property and assignment and rolls back conversion on failed audit', async () => {
  const f = await fixture();
  const other = await fixture();
  await f
    .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ', 'ASSIGN'])
    .expect(201);
  await f.convert(f.manager.id).expect(403);
  await f.convert(f.staff.id, 2).expect(409);
  const mock = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Forced audit rollback'));
  try {
    await f.convert().expect(500);
  } finally {
    mock.mockRestore();
  }
  expect(
    await prisma.workOrder.count({ where: { requestId: f.source.id } }),
  ).toBe(0);
  const attempts = await Promise.all([f.convert(), f.convert()]);
  expect(attempts.map((result) => result.status).sort()).toEqual([200, 201]);
  const order = attempts[0]!.body;
  const wrongLocation = await prisma.property.create({
    data: { reference: randomUUID(), name: 'Different property' },
  });
  await prisma.unit.update({
    where: { id: other.unit.id },
    data: { propertyId: wrongLocation.id },
  });
  await other.convert().expect(409);
  await prisma.unit.update({
    where: { id: other.unit.id },
    data: { propertyId: other.property.id },
  });
  const second = (await other.convert().expect(201)).body;
  const detail = (
    await api
      .get(orders + '/' + order.id)
      .set('x-test-user', f.manager.id)
      .expect(200)
  ).body;
  expect(detail.brief).toBe('Inspect the isolation valve');
  expect(JSON.stringify(detail)).not.toMatch(
    /Private title|Sensitive tenant|phoneNumber|tenantId|requestId/,
  );
  await api
    .get(orders + '/' + second.id)
    .set('x-test-user', f.manager.id)
    .expect(404);
  await api
    .get(orders + '?cursor=' + second.id)
    .set('x-test-user', f.manager.id)
    .expect(404);
  await api
    .get(orders + '?propertyId=' + other.property.id)
    .set('x-test-user', f.manager.id)
    .expect(200)
    .expect((result) =>
      expect(result.body).toEqual({ items: [], nextCursor: null }),
    );
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.caretaker.id)
    .expect(404);
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.resident.id)
    .expect(403);
});

it('schedules assigned work, requires an independent reviewer and preserves estimate and completion evidence', async () => {
  const f = await fixture();
  const snapshot = async () =>
    Promise.all([
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.paymentAllocation.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
      prisma.reversal.count(),
    ]);
  const before = await snapshot();
  const assign = (
    await f
      .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ', 'EXECUTE', 'VERIFY'])
      .expect(201)
  ).body;
  const order = (await f.convert().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: assign.id,
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'ESTIMATE',
    expectedRevision: 1,
    estimateMinor: '123456',
  }).expect(200);
  const schedule = {
    action: 'SCHEDULE',
    expectedRevision: 2,
    start: timestamp(1),
    end: timestamp(15),
  };
  const races = await Promise.all([
    action(order.id, f.staff.id, schedule),
    action(order.id, f.staff.id, schedule),
  ]);
  expect(races.map((result) => result.status).sort()).toEqual([200, 409]);
  await action(order.id, f.manager.id, {
    action: 'START',
    expectedRevision: 3,
  }).expect(200);
  await action(order.id, f.manager.id, {
    action: 'SUBMIT_COMPLETION',
    expectedRevision: 4,
    evidence: 'Isolation valve tested',
  }).expect(200);
  await action(order.id, f.manager.id, {
    action: 'COMPLETE',
    expectedRevision: 5,
    reason: 'Self approval',
  }).expect(403);
  await action(order.id, f.staff.id, {
    action: 'REWORK',
    expectedRevision: 5,
    reason: 'Repeat pressure test',
  }).expect(200);
  await action(order.id, f.manager.id, {
    action: 'SUBMIT_COMPLETION',
    expectedRevision: 6,
    evidence: 'Pressure test completed',
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'COMPLETE',
    expectedRevision: 7,
    reason: 'Confirmed test',
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'CANCEL',
    expectedRevision: 8,
    reason: 'Forbidden reopening',
  }).expect(409);
  const history = (
    await api
      .get(orders + '/' + order.id + '/history')
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body.items;
  expect(history[2].details).toEqual({
    currency: 'KES',
    estimateMinor: '123456',
  });
  expect(history[5].details.evidence).toBe('Isolation valve tested');
  expect(history[7].details.evidence).toBe('Pressure test completed');
  await expect(
    prisma.workOrderEvent.delete({
      where: { workOrderId_revision: { workOrderId: order.id, revision: 5 } },
    }),
  ).rejects.toThrow();
  expect(await snapshot()).toEqual(before);
});

it('serializes revocation with assignment-sensitive updates and requires reassignment afterward', async () => {
  const f = await fixture();
  const assignment = (await f.approve().expect(201)).body;
  const order = (await f.convert().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: assignment.id,
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 1,
    start: timestamp(1),
    end: timestamp(15),
  }).expect(200);
  const changes = await Promise.all([
    api
      .post(assignments + '/' + assignment.id + '/revoke')
      .set('x-test-user', f.staff.id)
      .send({ reason: 'End coverage' }),
    action(order.id, f.caretaker.id, { action: 'START', expectedRevision: 2 }),
  ]);
  expect(changes[0]!.status).toBe(204);
  expect([200, 404]).toContain(changes[1]!.status);
  await api
    .get(orders + '/' + order.id)
    .set('x-test-user', f.caretaker.id)
    .expect(404);
  await action(order.id, f.caretaker.id, {
    action: 'SUBMIT_COMPLETION',
    expectedRevision: 3,
    evidence: 'Late access',
  }).expect(404);
  const staffOrder = (
    await api
      .get(orders + '/' + order.id)
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body;
  expect(staffOrder.needsReassignment).toBe(true);
});

it('keeps the old booking in history when a replacement worker needs a new schedule', async () => {
  const f = await fixture();
  const old = (await f.approve().expect(201)).body;
  const nextWorker = await account('CARETAKER');
  const replacement = (
    await f
      .approve(nextWorker.id, 'CARETAKER', ['READ', 'EXECUTE'], {
        endsAt: timestamp(8),
      })
      .expect(201)
  ).body;
  const order = (await f.convert().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: old.id,
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 1,
    start: timestamp(1),
    end: timestamp(15),
  }).expect(200);
  await api
    .post(assignments + '/' + old.id + '/revoke')
    .set('x-test-user', f.staff.id)
    .send({ reason: 'End coverage' })
    .expect(204);
  const reset = (
    await action(order.id, f.staff.id, {
      action: 'ASSIGN',
      expectedRevision: 2,
      assignmentId: replacement.id,
    }).expect(200)
  ).body;
  expect(reset).toMatchObject({
    status: 'OPEN',
    scheduledStart: null,
    scheduledEnd: null,
    assignmentId: replacement.id,
  });
  const history = (
    await api
      .get(orders + '/' + order.id + '/history')
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body.items;
  expect(history[2]).toMatchObject({
    kind: 'SCHEDULE',
    details: { start: expect.any(String), end: expect.any(String) },
  });
  expect(history[3]).toMatchObject({
    kind: 'ASSIGN',
    details: { resetSchedule: true },
  });
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 3,
    start: timestamp(1),
    end: timestamp(5),
  }).expect(200);
});

async function activeWork() {
  const f = await fixture();
  const replacement = await account('CARETAKER');
  const previous = (await f.approve().expect(201)).body;
  const next = (await f.approve(replacement.id).expect(201)).body;
  const order = (await f.convert().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: previous.id,
  }).expect(200);
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 1,
    start: timestamp(1),
    end: timestamp(15),
  }).expect(200);
  await action(order.id, f.caretaker.id, {
    action: 'START',
    expectedRevision: 2,
  }).expect(200);
  const handoff = {
    action: 'HANDOFF',
    expectedRevision: 3,
    assignmentId: next.id,
    reason: 'Shift ended',
  };
  return { ...f, replacement, previous, next, order, handoff };
}

it('requires an audited handoff, a new schedule and a separate start before replacement completion', async () => {
  const f = await activeWork();
  const financeCounts = () =>
    Promise.all([
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.paymentAllocation.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
      prisma.reversal.count(),
    ]);
  const before = await financeCounts();
  await action(f.order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 3,
    assignmentId: f.next.id,
  }).expect(409);
  await expect(
    prisma.workOrder.update({
      where: { id: f.order.id },
      data: { assignmentId: f.next.id, revision: 4 },
    }),
  ).rejects.toThrow();
  await expect(
    prisma.workOrder.update({
      where: { id: f.order.id },
      data: {
        assignmentId: f.next.id,
        revision: 4,
        status: 'OPEN',
        scheduledStart: null,
        scheduledEnd: null,
      },
    }),
  ).rejects.toThrow();
  await action(f.order.id, f.staff.id, {
    ...f.handoff,
    assignmentId: f.previous.id,
  }).expect(409);
  await action(f.order.id, f.manager.id, f.handoff).expect(404);
  await f
    .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ', 'ASSIGN'])
    .expect(201);
  const allowed = (
    await api
      .get(orders + '/' + f.order.id)
      .set('x-test-user', f.manager.id)
      .expect(200)
  ).body.allowedActions;
  expect(allowed).toContain('HANDOFF');
  expect(allowed).not.toContain('ASSIGN');
  const fail = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await action(f.order.id, f.manager.id, f.handoff).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(
    await prisma.workOrder.findUnique({ where: { id: f.order.id } }),
  ).toMatchObject({
    assignmentId: f.previous.id,
    status: 'IN_PROGRESS',
    revision: 3,
    scheduledStart: expect.any(Date),
  });
  expect(
    await prisma.workOrderEvent.count({ where: { workOrderId: f.order.id } }),
  ).toBe(4);

  const reset = (await action(f.order.id, f.manager.id, f.handoff).expect(200))
    .body;
  expect(reset).toMatchObject({
    assignmentId: f.next.id,
    status: 'OPEN',
    revision: 4,
    scheduledStart: null,
    scheduledEnd: null,
  });
  const submit = (worker: string, revision: number) =>
    action(f.order.id, worker, {
      action: 'SUBMIT_COMPLETION',
      expectedRevision: revision,
      evidence: 'Valve tested',
    });
  await submit(f.caretaker.id, 4).expect(404);
  await submit(f.replacement.id, 4).expect(409);
  await action(f.order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 4,
    start: timestamp(1),
    end: timestamp(15),
  }).expect(200);
  await submit(f.replacement.id, 5).expect(409);
  await action(f.order.id, f.replacement.id, {
    action: 'START',
    expectedRevision: 5,
  }).expect(200);
  await submit(f.replacement.id, 6).expect(200);
  const items = (
    await api
      .get(orders + '/' + f.order.id + '/history')
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body.items;
  expect(items[2]).toMatchObject({
    kind: 'SCHEDULE',
    details: { start: expect.any(String) },
  });
  expect(items[3]).toMatchObject({ kind: 'START', actorId: f.caretaker.id });
  expect(items[4]).toMatchObject({
    kind: 'HANDOFF',
    actorId: f.manager.id,
    details: {
      reason: f.handoff.reason,
      previousAssignmentId: f.previous.id,
      previousWorkerId: f.caretaker.id,
      assignmentId: f.next.id,
      workerId: f.replacement.id,
    },
  });
  expect(items[6]).toMatchObject({ kind: 'START', actorId: f.replacement.id });
  expect(
    await prisma.auditLog.count({
      where: {
        entity: 'WorkOrder',
        entityId: f.order.id,
        action: 'WORK_ORDER_HANDOFF',
      },
    }),
  ).toBe(1);
  expect(await financeCounts()).toEqual(before);
});

it('denies handoff when replacement revocation commits while the handoff is in flight', async () => {
  const f = await activeWork();
  let entered!: () => void;
  let release!: () => void;
  const revocationEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = auditService.logInTransaction.bind(auditService);
  const spy = vi
    .spyOn(auditService, 'logInTransaction')
    .mockImplementation(async (tx, params) => {
      if (
        params.action === 'WORK_ASSIGNMENT_REVOKED' &&
        params.entityId === f.next.id
      ) {
        entered();
        await gate;
      }
      await original(tx, params);
    });
  const revoke = api
    .post(assignments + '/' + f.next.id + '/revoke')
    .set('x-test-user', f.staff.id)
    .send({ reason: 'Replacement no longer eligible' })
    .then((result) => result);
  try {
    await Promise.race([
      revocationEntered,
      revoke.then(() => {
        throw new Error('Revocation did not acquire the assignment lock');
      }),
    ]);
    const attempt = action(f.order.id, f.staff.id, f.handoff).then(
      (result) => result,
    );
    let blocked = false;
    for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
      const [row] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state = 'active'
            AND wait_event_type = 'Lock' AND query LIKE 'SELECT id FROM property_management_assignments%'
        ) AS waiting
      `;
      blocked = row?.waiting ?? false;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(blocked).toBe(true);
    release();
    expect((await revoke).status).toBe(204);
    expect((await attempt).status).toBe(409);
    expect(
      await prisma.workOrder.findUnique({ where: { id: f.order.id } }),
    ).toMatchObject({
      assignmentId: f.previous.id,
      status: 'IN_PROGRESS',
      revision: 3,
    });
    expect(
      await prisma.workOrderEvent.count({
        where: { workOrderId: f.order.id, kind: 'HANDOFF' },
      }),
    ).toBe(0);
  } finally {
    release();
    await revoke;
    spy.mockRestore();
  }
});

it('retains a scheduled booking covered by the replacement assignment', async () => {
  const f = await fixture();
  const previous = (await f.approve().expect(201)).body;
  const nextWorker = await account('CARETAKER');
  const replacement = (await f.approve(nextWorker.id).expect(201)).body;
  const order = (await f.convert().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: previous.id,
  }).expect(200);
  const start = timestamp(1);
  const end = timestamp(15);
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 1,
    start,
    end,
  }).expect(200);
  const assigned = (
    await action(order.id, f.staff.id, {
      action: 'ASSIGN',
      expectedRevision: 2,
      assignmentId: replacement.id,
    }).expect(200)
  ).body;
  expect(assigned).toMatchObject({
    assignmentId: replacement.id,
    status: 'SCHEDULED',
    scheduledStart: start,
    scheduledEnd: end,
  });
  await action(order.id, f.caretaker.id, {
    action: 'START',
    expectedRevision: 3,
  }).expect(404);
  await action(order.id, nextWorker.id, {
    action: 'START',
    expectedRevision: 3,
  }).expect(200);
});

const vendors = '/v1/api/admin/vendors';
const vendorPath = (orderId: string) =>
  orders + '/' + orderId + '/vendor-engagements';
const postAs = (path: string, actor: string, body: object) =>
  api.post(path).set('x-test-user', actor).send(body);
const getAs = (path: string, actor: string) =>
  api.get(path).set('x-test-user', actor);
async function vendorFixture() {
  const f = await fixture();
  const order = (await f.convert().expect(201)).body;
  const worker = (await f.approve().expect(201)).body;
  await action(order.id, f.staff.id, {
    action: 'ASSIGN',
    expectedRevision: 0,
    assignmentId: worker.id,
  }).expect(200);
  const startsAt = timestamp(1);
  const endsAt = timestamp(15);
  await action(order.id, f.staff.id, {
    action: 'SCHEDULE',
    expectedRevision: 1,
    start: startsAt,
    end: endsAt,
  }).expect(200);
  const vendor = (
    await postAs(vendors, f.staff.id, {
      type: 'ORGANISATION',
      displayName: 'Valve Services',
      contactName: 'Private contact',
      phone: '+254700000456',
      email: 'private@example.test',
    }).expect(201)
  ).body;
  const adminVendor = (operation: object) =>
    postAs(vendors + '/' + vendor.id + '/actions', f.staff.id, operation);
  await adminVendor({ action: 'ACTIVATE', expectedRevision: 0 }).expect(409);
  await adminVendor({
    action: 'VERIFY',
    expectedRevision: 0,
    method: 'Registry review',
    evidenceReference: 'Protected proof',
  }).expect(200);
  await adminVendor({ action: 'ACTIVATE', expectedRevision: 1 }).expect(200);
  const approvalBody = {
    expectedRevision: 2,
    propertyId: f.property.id,
    category: 'PLUMBING',
    startsAt: timestamp(-10),
    endsAt,
    evidenceReference: 'Protected scope evidence',
  };
  const response = (
    await postAs(
      vendors + '/' + vendor.id + '/approvals',
      f.staff.id,
      approvalBody,
    ).expect(201)
  ).body;
  const path = vendorPath(order.id);
  const plan = {
    expectedWorkRevision: 2,
    approvalId: response.approval.id,
    brief: 'Inspect the external valve',
    startsAt,
    endsAt,
  };
  const engage = (actor = f.staff.id, body = plan) => postAs(path, actor, body);
  const change = (engagementId: string, payload: object, actor = f.staff.id) =>
    postAs(path + '/' + engagementId + '/actions', actor, payload);
  return {
    ...f,
    order,
    worker,
    vendor,
    adminVendor,
    approvalBody,
    approval: response.approval,
    path,
    plan,
    engage,
    change,
  };
}

it('shows the dispatched organisation phone only to the requesting tenant during the engagement', async () => {
  const f = await vendorFixture();
  const other = await fixture();
  const detail = '/v1/api/tenant/maintenance/requests/' + f.source.id;
  const engagement = (await f.engage().expect(201)).body;
  expect((await getAs(detail, f.resident.id).expect(200)).body.contractors).toEqual([]);
  const alerts = '/v1/api/tenant/maintenance/notifications';
  expect((await getAs(alerts, f.resident.id).expect(200)).body.dispatched).toEqual([]);
  await f.change(engagement.id, { action: 'DISPATCH', expectedRevision: 0 }).expect(200);
  vi.setSystemTime(new Date(new Date(f.plan.startsAt).getTime() + 1000));
  try {
    expect((await getAs(detail, f.resident.id).expect(200)).body.contractors).toEqual([
      { displayName: 'Valve Services', phone: '+254700000456' },
    ]);
    await getAs(detail, other.resident.id).expect(404);
    expect((await getAs(alerts, f.resident.id).expect(200)).body.dispatched).toEqual([f.source.id]);
    expect((await getAs(alerts, other.resident.id).expect(200)).body.dispatched).toEqual([]);
    vi.setSystemTime(new Date(f.plan.endsAt));
    expect((await getAs(alerts, f.resident.id).expect(200)).body.dispatched).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('verifies vendor identity, enforces half-open scoped approvals and isolates operational projections', async () => {
  const f = await vendorFixture();
  const other = await fixture();
  await f
    .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ', 'ASSIGN'])
    .expect(201);
  await f.engage(f.manager.id).expect(404);
  const managerAssignment =
    await prisma.propertyManagementAssignment.findFirstOrThrow({
      where: { userId: f.manager.id },
    });
  await f
    .approve(
      f.manager.id,
      'PROPERTY_MANAGER',
      ['READ', 'VENDOR_READ', 'VENDOR_MANAGE'],
      { supersedesId: managerAssignment.id },
    )
    .expect(201);
  const second = (await other.convert().expect(201)).body;
  await getAs(vendorPath(second.id), f.manager.id).expect(404);
  await getAs(f.path, f.resident.id).expect(403);
  await getAs(vendors, f.manager.id).expect(403);
  const list = (
    await getAs(f.path + '/eligible', f.manager.id)
      .query({ startsAt: f.plan.startsAt, endsAt: f.plan.endsAt })
      .expect(200)
  ).body;
  expect(list.items).toEqual([
    {
      id: f.approval.id,
      displayName: 'Valve Services',
      reference: f.vendor.reference,
    },
  ]);
  await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
    ...f.approvalBody,
    expectedRevision: 3,
  }).expect(409);
  const boundary = (
    await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
      ...f.approvalBody,
      expectedRevision: 3,
      startsAt: f.approval.endsAt,
      endsAt: timestamp(40),
    }).expect(201)
  ).body;
  expect(boundary.approval.startsAt).toBe(f.approval.endsAt);
  const archived = await prisma.property.create({ data: { name: 'Archived vendor target', reference: randomUUID(), status: 'ARCHIVED' } });
  await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
    ...f.approvalBody, expectedRevision: 4, propertyId: archived.id,
  }).expect(409);
  const misplaced = (
    await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
      ...f.approvalBody,
      expectedRevision: 4,
      propertyId: other.property.id,
    }).expect(201)
  ).body.approval;
  await f
    .engage(f.manager.id, { ...f.plan, approvalId: misplaced.id })
    .expect(404);
  const mismatch = (
    await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
      ...f.approvalBody,
      expectedRevision: 5,
      category: 'ELECTRICAL',
    }).expect(201)
  ).body.approval;
  await f
    .engage(f.manager.id, { ...f.plan, approvalId: mismatch.id })
    .expect(404);
  await f
    .engage(f.manager.id, { ...f.plan, endsAt: timestamp(16) })
    .expect(409);
  const engagement = (await f.engage(f.manager.id).expect(201)).body;
  await expect(
    prisma.workOrderVendorEngagement.create({
      data: {
        workOrderId: f.order.id,
        approvalId: f.approval.id,
        vendorReference: f.vendor.reference,
        vendorDisplayName: f.vendor.displayName,
        verificationVersion: 1,
        brief: 'Duplicate plan',
        startsAt: f.plan.startsAt,
        endsAt: f.plan.endsAt,
      },
    }),
  ).rejects.toThrow();
  await f.engage(f.manager.id).expect(409);
  const coordination = (await getAs(f.path, f.caretaker.id).expect(200)).body;
  expect(coordination.canManage).toBe(false);
  expect(Object.keys(coordination.items[0]).sort()).toEqual([
    'brief',
    'endsAt',
    'id',
    'requiresReview',
    'startsAt',
    'status',
    'vendorDisplayName',
  ]);
  await getAs(f.path + '/' + engagement.id + '/history', f.caretaker.id).expect(
    404,
  );
  const scoped = (await getAs(f.path, f.manager.id).expect(200)).body;
  expect(JSON.stringify(scoped)).not.toMatch(
    /private@example|Protected scope|Sensitive tenant report|tenantId/,
  );
});

it('blocks an expired approval at dispatch and rolls back and preserves service evidence on interruption', async () => {
  const f = await vendorFixture();
  const financial = async () =>
    Promise.all([
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.paymentAllocation.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
      prisma.reversal.count(),
    ]);
  const expired = await prisma.vendorPropertyApproval.create({
    data: {
      vendorId: f.vendor.id,
      propertyId: f.property.id,
      category: 'PLUMBING',
      verificationVersion: 1,
      startsAt: timestamp(-60),
      endsAt: timestamp(-20),
    },
  });
  await f
    .engage(f.staff.id, {
      ...f.plan,
      approvalId: expired.id,
      startsAt: timestamp(-30),
      endsAt: timestamp(-20),
    })
    .expect(409);
  const before = await financial();
  const engagement = (await f.engage().expect(201)).body;
  const fail = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await f
      .change(engagement.id, { action: 'DISPATCH', expectedRevision: 0 })
      .expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(
    await prisma.workOrderVendorEngagement.findUnique({
      where: { id: engagement.id },
    }),
  ).toMatchObject({ status: 'PLANNED', revision: 0 });
  expect(
    await prisma.vendorEngagementEvent.count({
      where: { engagementId: engagement.id },
    }),
  ).toBe(1);
  await f
    .change(engagement.id, { action: 'DISPATCH', expectedRevision: 0 })
    .expect(200);
  await f
    .change(engagement.id, {
      action: 'RECORD_OUTCOME',
      expectedRevision: 1,
      outcome: 'Serviced valve',
    })
    .expect(200);
  expect(
    await prisma.workOrder.findUnique({ where: { id: f.order.id } }),
  ).toMatchObject({ status: 'SCHEDULED', revision: 2 });
  await f
    .adminVendor({
      action: 'SUSPEND',
      expectedRevision: 3,
      reason: 'Confirm operating authority',
    })
    .expect(200);
  await f
    .change(engagement.id, { action: 'CLOSE', expectedRevision: 2 })
    .expect(409);
  await getAs(f.path, f.staff.id)
    .expect(200)
    .expect((result) => expect(result.body.items[0].requiresReview).toBe(true));
  await f
    .change(engagement.id, {
      action: 'INTERRUPT',
      expectedRevision: 2,
      reason: 'Access contained by staff',
    })
    .expect(200);
  await f.engage().expect(409);
  await f
    .adminVendor({
      action: 'REVIEW_PROFILE',
      expectedRevision: 4,
      profile: { type: 'ORGANISATION', displayName: 'Renamed Services' },
      reason: 'Registry update',
    })
    .expect(200);
  await f
    .adminVendor({
      action: 'VERIFY',
      expectedRevision: 5,
      method: 'Registry',
      evidenceReference: 'Replacement proof',
    })
    .expect(200);
  await f.adminVendor({ action: 'ACTIVATE', expectedRevision: 6 }).expect(200);
  await f.engage().expect(409);
  const replacement = (
    await postAs(vendors + '/' + f.vendor.id + '/approvals', f.staff.id, {
      ...f.approvalBody,
      expectedRevision: 7,
      supersedesId: f.approval.id,
    }).expect(201)
  ).body.approval;
  const next = (
    await f
      .engage(f.staff.id, { ...f.plan, approvalId: replacement.id })
      .expect(201)
  ).body;
  expect(next.vendorDisplayName).toBe('Renamed Services');
  const records = (
    await getAs(
      vendors + '/' + f.vendor.id + '/service-history',
      f.staff.id,
    ).expect(200)
  ).body.items;
  expect(
    records.find((item: { id: string }) => item.id === engagement.id),
  ).toMatchObject({
    vendorDisplayName: 'Valve Services',
    status: 'INTERRUPTED',
  });
  expect(
    await prisma.vendorEngagementEvent.count({
      where: { engagementId: engagement.id },
    }),
  ).toBe(4);
  await expect(
    prisma.vendorEngagementEvent.delete({
      where: {
        engagementId_revision: { engagementId: engagement.id, revision: 0 },
      },
    }),
  ).rejects.toThrow();
  expect(await financial()).toEqual(before);
});

async function duringVendorRevocation(
  before: () => PromiseLike<request.Response>,
  actionName: string,
  competing: () => PromiseLike<request.Response>,
  waitQuery: string,
) {
  let locked!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const real = auditService.logInTransaction.bind(auditService);
  const spy = vi
    .spyOn(auditService, 'logInTransaction')
    .mockImplementation(async (tx, params) => {
      if (params.action === actionName) {
        locked();
        await gate;
      }
      await real(tx, params);
    });
  const revocation = Promise.resolve(before());
  try {
    await Promise.race([
      entered,
      revocation.then((result) => {
        throw new Error('Revocation ended early: ' + result.status);
      }),
    ]);
    const candidate = Promise.resolve(competing());
    let blocked = false;
    for (let i = 0; i < 60 && !blocked; i++) {
      const [row] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND state='active' AND wait_event_type='Lock' AND query LIKE ${waitQuery}) AS waiting
      `;
      blocked = row?.waiting ?? false;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(blocked).toBe(true);
    release();
    expect([200, 201, 204]).toContain((await revocation).status);
    return (await candidate).status;
  } finally {
    release();
    await revocation;
    spy.mockRestore();
  }
}

it('serializes vendor suspension and dispatch and preserves the existing plan', async () => {
  const f = await vendorFixture();
  const e = (await f.engage().expect(201)).body;
  const status = await duringVendorRevocation(
    () =>
      f.adminVendor({
        action: 'SUSPEND',
        expectedRevision: 3,
        reason: 'Suspend access',
      }),
    'VENDOR_SUSPEND',
    () => f.change(e.id, { action: 'DISPATCH', expectedRevision: 0 }),
    'SELECT id FROM vendors%',
  );
  expect(status).toBe(409);
  expect(
    await prisma.workOrderVendorEngagement.findUnique({ where: { id: e.id } }),
  ).toMatchObject({ status: 'PLANNED', revision: 0 });
});

it('serializes property approval revocation with planning', async () => {
  const f = await vendorFixture();
  const status = await duringVendorRevocation(
    () =>
      postAs(
        vendors + '/' + f.vendor.id + '/approvals/' + f.approval.id + '/revoke',
        f.staff.id,
        { expectedRevision: 3, reason: 'Property scope withdrawn' },
      ),
    'VENDOR_APPROVAL_REVOKED',
    () => f.engage(),
    'SELECT id FROM vendors%',
  );
  expect(status).toBe(409);
  expect(
    await prisma.workOrderVendorEngagement.count({
      where: { workOrderId: f.order.id },
    }),
  ).toBe(0);
});

it('serializes staff assignment revocation with planning', async () => {
  const f = await vendorFixture();
  const grant = (
    await f
      .approve(f.manager.id, 'PROPERTY_MANAGER', [
        'READ',
        'VENDOR_READ',
        'VENDOR_MANAGE',
      ])
      .expect(201)
  ).body;
  const status = await duringVendorRevocation(
    () =>
      postAs(assignments + '/' + grant.id + '/revoke', f.staff.id, {
        reason: 'Manager no longer assigned',
      }),
    'WORK_ASSIGNMENT_REVOKED',
    () => f.engage(f.manager.id),
    'SELECT id FROM property_management_assignments%',
  );
  expect(status).toBe(404);
  expect(
    await prisma.workOrderVendorEngagement.count({
      where: { workOrderId: f.order.id },
    }),
  ).toBe(0);
});

it.each(['PLANNED', 'DISPATCHED', 'OUTCOME_RECORDED'] as const)(
  'denies independent work-order completion while the vendor engagement is %s',
  async (status) => {
    const f = await vendorFixture();
    const engagement = (await f.engage().expect(201)).body;
    let revision = 0;
    if (status !== 'PLANNED') {
      await f
        .change(engagement.id, {
          action: 'DISPATCH',
          expectedRevision: revision++,
        })
        .expect(200);
    }
    if (status === 'OUTCOME_RECORDED') {
      await f
        .change(engagement.id, {
          action: 'RECORD_OUTCOME',
          expectedRevision: revision++,
          outcome: 'Valve test reported',
        })
        .expect(200);
    }
    await action(f.order.id, f.caretaker.id, {
      action: 'START',
      expectedRevision: 2,
    }).expect(200);
    await action(f.order.id, f.caretaker.id, {
      action: 'SUBMIT_COMPLETION',
      expectedRevision: 3,
      evidence: 'Staff pressure test',
    }).expect(200);
    const completion = {
      action: 'COMPLETE',
      expectedRevision: 4,
      reason: 'Independently verified work',
    };
    await action(f.order.id, f.staff.id, completion)
      .expect(409)
      .expect((result) =>
        expect(result.body.error.message).toMatch(/open vendor engagement/i),
      );
    expect(
      await prisma.workOrder.findUnique({ where: { id: f.order.id } }),
    ).toMatchObject({
      status: 'COMPLETION_SUBMITTED',
      revision: 4,
    });
    expect(
      await prisma.workOrderVendorEngagement.findUnique({
        where: { id: engagement.id },
      }),
    ).toMatchObject({ status, revision });
    expect(
      await prisma.workOrderEvent.count({ where: { workOrderId: f.order.id } }),
    ).toBe(5);
    if (status !== 'OUTCOME_RECORDED') return;

    const fail = vi
      .spyOn(auditService, 'logInTransaction')
      .mockRejectedValueOnce(new Error('Audit unavailable'));
    try {
      await f
        .change(engagement.id, { action: 'CLOSE', expectedRevision: revision })
        .expect(500);
    } finally {
      fail.mockRestore();
    }
    expect(
      await prisma.vendorEngagementEvent.count({
        where: { engagementId: engagement.id },
      }),
    ).toBe(3);
    await action(f.order.id, f.staff.id, completion).expect(409);
    await f
      .change(engagement.id, { action: 'CLOSE', expectedRevision: revision })
      .expect(200);
    await action(f.order.id, f.staff.id, completion).expect(200);
    await f
      .engage(f.staff.id, { ...f.plan, expectedWorkRevision: 5 })
      .expect(409);
    await f
      .change(engagement.id, { action: 'DISPATCH', expectedRevision: 3 })
      .expect(409);
    expect(
      await prisma.workOrderVendorEngagement.findUnique({
        where: { id: engagement.id },
      }),
    ).toMatchObject({ status: 'CLOSED', revision: 3 });
    await expect(
      prisma.workOrderEvent.delete({
        where: {
          workOrderId_revision: { workOrderId: f.order.id, revision: 4 },
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.vendorEngagementEvent.delete({
        where: {
          engagementId_revision: { engagementId: engagement.id, revision: 3 },
        },
      }),
    ).rejects.toThrow();
  },
);

it('requires explicit interruption before cancelling a work order with dispatched vendor work', async () => {
  const f = await vendorFixture();
  const engagement = (await f.engage().expect(201)).body;
  await f
    .change(engagement.id, { action: 'DISPATCH', expectedRevision: 0 })
    .expect(200);
  const cancellation = {
    action: 'CANCEL',
    expectedRevision: 2,
    reason: 'Cancelled by operations',
  };
  await action(f.order.id, f.staff.id, cancellation).expect(409);
  await f
    .change(engagement.id, {
      action: 'INTERRUPT',
      expectedRevision: 1,
      reason: 'Vendor acknowledged stop',
    })
    .expect(200);
  await action(f.order.id, f.staff.id, cancellation).expect(200);
  await f
    .engage(f.staff.id, { ...f.plan, expectedWorkRevision: 3 })
    .expect(409);
  expect(
    await prisma.workOrderVendorEngagement.findUnique({
      where: { id: engagement.id },
    }),
  ).toMatchObject({ status: 'INTERRUPTED', revision: 2 });
});

it('serializes planning and work-order closure regardless of which mutation locks first', async () => {
  const planner = await vendorFixture();
  const cancellation = {
    action: 'CANCEL',
    expectedRevision: 2,
    reason: 'Cancelled by operations',
  };
  const before = await Promise.all([
    prisma.rentCharge.count(),
    prisma.payment.count(),
    prisma.paymentAllocation.count(),
    prisma.financialAdjustment.count(),
    prisma.penaltyEntry.count(),
    prisma.reversal.count(),
  ]);
  const blockedCancellation = await duringVendorRevocation(
    () => planner.engage(),
    'VENDOR_PLANNED',
    () => action(planner.order.id, planner.staff.id, cancellation),
    'SELECT id FROM work_orders%',
  );
  expect(blockedCancellation).toBe(409);
  const engagement = await prisma.workOrderVendorEngagement.findFirstOrThrow({
    where: { workOrderId: planner.order.id },
  });
  await planner
    .change(engagement.id, {
      action: 'CANCEL',
      expectedRevision: 0,
      reason: 'Access plan withdrawn',
    })
    .expect(200);
  await action(planner.order.id, planner.staff.id, cancellation).expect(200);
  const closer = await vendorFixture();
  const blockedPlanning = await duringVendorRevocation(
    () => action(closer.order.id, closer.staff.id, cancellation),
    'WORK_ORDER_CANCEL',
    () =>
      closer.engage(closer.staff.id, {
        ...closer.plan,
        expectedWorkRevision: 3,
      }),
    'SELECT id FROM work_orders%',
  );
  expect(blockedPlanning).toBe(409);
  expect(
    await prisma.workOrderVendorEngagement.count({
      where: { workOrderId: closer.order.id },
    }),
  ).toBe(0);
  expect(
    await Promise.all([
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.paymentAllocation.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
      prisma.reversal.count(),
    ]),
  ).toEqual(before);
});

const inspections = '/v1/api/operations/inspections';
const inspectionTemplates = '/v1/api/admin/inspection-templates';
async function inspectionFixture(
  inspectorRole: 'CARETAKER' | 'PROPERTY_MANAGER' = 'CARETAKER',
  targetType: 'UNIT' | 'PROPERTY' = 'UNIT',
) {
  const f = await fixture();
  const inspector = inspectorRole === 'CARETAKER' ? f.caretaker : f.manager;
  const caps =
    inspectorRole === 'CARETAKER'
      ? ['READ', 'INSPECTION_READ', 'INSPECTION_EXECUTE']
      : ['READ', 'INSPECTION_READ', 'INSPECTION_EXECUTE', 'INSPECTION_REVIEW'];
  const grant = (await f.approve(inspector.id, inspectorRole, caps).expect(201))
    .body;
  const templatePayload = {
    templateKey: randomUUID(),
    version: 1,
    title: 'Move-out condition',
    items: [{ key: 'valve', label: 'Valve', required: true }],
  };
  const template = (
    await postAs(inspectionTemplates, f.staff.id, templatePayload).expect(201)
  ).body;
  const booking = {
    propertyId: f.property.id,
    target: {
      type: targetType,
      id: targetType === 'UNIT' ? f.unit.id : f.property.id,
    },
    templateVersionId: template.id,
    assignmentId: grant.id,
    startsAt: timestamp(1),
    endsAt: timestamp(20),
  };
  const scheduled = (await postAs(inspections, f.staff.id, booking).expect(201))
    .body;
  const path = inspections + '/' + scheduled.id;
  const execute = (payload: object, actor = inspector.id) =>
    postAs(path + '/actions', actor, payload);
  const finding = (expectedRevision: number, summary: string) =>
    postAs(path + '/findings/valve', inspector.id, {
      expectedRevision,
      finding: {
        condition: 'DEFECT',
        severity: 'HIGH',
        summary,
        evidenceReference: 'vault:protected-proof',
      },
    });
  return {
    ...f,
    inspector,
    grant,
    scheduled,
    path,
    execute,
    finding,
    booking,
    templatePayload,
    template,
  };
}
it('pins checklist versions, enforces required findings and independent review, and preserves rework history', async () => {
  const f = await inspectionFixture('PROPERTY_MANAGER');
  const outsider = await fixture();
  const propertyOptions = inspections + '/property-options';
  const visible = await getAs(propertyOptions, f.manager.id).expect(200);
  expect(visible.body.options.map(({ id }: { id: string }) => id)).toEqual([f.property.id]);
  const hidden = await getAs(propertyOptions, outsider.manager.id).expect(200);
  expect(hidden.body.options).toEqual([]);
  await getAs(propertyOptions, f.resident.id).expect(403);
  await getAs(f.path, outsider.manager.id).expect(404);
  await getAs(f.path, f.resident.id).expect(403);
  await postAs(inspectionTemplates, f.manager.id, {
    ...f.templatePayload,
    version: 2,
  }).expect(403);
  await postAs(inspectionTemplates, f.staff.id, {
    ...f.templatePayload,
    version: 2,
    items: [{ key: 'other', label: 'Different checklist', required: true }],
  }).expect(201);
  await expect(
    prisma.inspectionTemplateVersion.update({
      where: { id: f.template.id },
      data: { title: 'Changed' },
    }),
  ).rejects.toThrow();
  await f.execute({ action: 'START', expectedRevision: 0 }).expect(200);
  await f.execute({ action: 'SUBMIT', expectedRevision: 1 }).expect(409);
  const first = (await f.finding(1, 'Original defect').expect(201)).body
    .finding;
  await f.execute({ action: 'SUBMIT', expectedRevision: 2 }).expect(200);
  await f.execute({ action: 'FINALISE', expectedRevision: 3 }).expect(403);
  await f
    .execute(
      {
        action: 'REWORK',
        expectedRevision: 3,
        reason: 'Verify the isolation valve',
      },
      f.staff.id,
    )
    .expect(200);
  const latest = (await f.finding(4, 'Updated defect').expect(201)).body
    .finding;
  await f.execute({ action: 'SUBMIT', expectedRevision: 5 }).expect(200);
  await f
    .execute({ action: 'FINALISE', expectedRevision: 6 }, f.staff.id)
    .expect(200);
  await f
    .execute(
      { action: 'CANCEL', expectedRevision: 7, reason: 'Already finalised' },
      f.staff.id,
    )
    .expect(409);
  const detail = (await getAs(f.path, f.manager.id).expect(200)).body;
  expect(detail.template.version).toBe(1);
  expect(detail.findings).toMatchObject([
    { id: latest.id, summary: 'Updated defect' },
  ]);
  const staff = (await getAs(f.path + '/findings', f.staff.id).expect(200)).body
    .items;
  expect(staff).toMatchObject([
    { id: first.id, evidenceReference: 'vault:protected-proof' },
    { id: latest.id, evidenceReference: 'vault:protected-proof' },
  ]);
  const manager = (await getAs(f.path + '/findings', f.manager.id).expect(200))
    .body.items;
  expect(
    manager.every((row: object) => !Object.hasOwn(row, 'evidenceReference')),
  ).toBe(true);
  await expect(
    prisma.inspectionFindingRevision.delete({ where: { id: first.id } }),
  ).rejects.toThrow();
});

it('links exactly one finalised defect to staff-origin maintenance atomically without tenant or ledger effects', async () => {
  const f = await inspectionFixture('CARETAKER', 'PROPERTY');
  const before = await Promise.all([
    prisma.lease.count(),
    prisma.workOrder.count(),
    prisma.workOrderVendorEngagement.count(),
    prisma.rentCharge.count(),
    prisma.payment.count(),
    prisma.financialAdjustment.count(),
    prisma.penaltyEntry.count(),
  ]);
  const originalStatus = (
    await prisma.unit.findUniqueOrThrow({ where: { id: f.unit.id } })
  ).status;
  await f.execute({ action: 'START', expectedRevision: 0 }).expect(200);
  const finding = (
    await f.finding(1, 'Private inspector observation').expect(201)
  ).body.finding;
  const referral = {
    expectedRevision: 4,
    findingId: finding.id,
    title: 'Inspect the valve',
    description: 'Approved operational summary',
    category: 'PLUMBING',
  };
  await postAs(f.path + '/referrals', f.staff.id, {
    ...referral,
    expectedRevision: 2,
  }).expect(409);
  await f.execute({ action: 'SUBMIT', expectedRevision: 2 }).expect(200);
  await f
    .execute({ action: 'FINALISE', expectedRevision: 3 }, f.staff.id)
    .expect(200);
  const fail = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await postAs(f.path + '/referrals', f.staff.id, referral).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(
    await prisma.inspectionMaintenanceReferral.count({
      where: { findingId: finding.id },
    }),
  ).toBe(0);
  const replies = await Promise.all([
    postAs(f.path + '/referrals', f.staff.id, referral),
    postAs(f.path + '/referrals', f.staff.id, referral),
  ]);
  expect(replies.map((reply) => reply.status).sort()).toEqual([200, 201]);
  expect(replies[0]?.body.requestId).toBe(replies[1]?.body.requestId);
  const requestId = replies[0]?.body.requestId as string;
  await postAs(f.path + '/referrals', f.staff.id, {
    ...referral,
    title: 'Different referral',
  }).expect(409);
  const stored = await prisma.maintenanceRequest.findUniqueOrThrow({
    where: { id: requestId },
  });
  expect(stored).toMatchObject({
    origin: 'INSPECTION',
    tenantId: null,
    leaseId: null,
    unitId: null,
    submitterId: f.staff.id,
    description: 'Approved operational summary',
    status: 'SUBMITTED',
  });
  expect(JSON.stringify(stored)).not.toMatch(
    /Private inspector observation|vault:protected/,
  );
  const root = '/v1/api/tenant/maintenance/requests';
  await getAs(root + '/' + requestId, f.resident.id).expect(404);
  await getAs(root + '/' + requestId + '/history', f.resident.id).expect(404);
  await getAs(root + '?cursor=' + requestId, f.resident.id).expect(404);
  await getAs(root, f.resident.id)
    .expect(200)
    .expect((reply) => {
      expect(
        reply.body.items.some((item: { id: string }) => item.id === requestId),
      ).toBe(false);
    });
  await getAs(
    '/v1/api/admin/maintenance/requests/' + requestId,
    f.staff.id,
  ).expect(200);
  await postAs(
    '/v1/api/admin/maintenance/requests/' + requestId + '/review',
    f.staff.id,
    { expectedRevision: 0 },
  ).expect(200);
  await postAs(
    '/v1/api/admin/maintenance/requests/' + requestId + '/approve',
    f.staff.id,
    { expectedRevision: 1 },
  ).expect(200);
  await postAs(
    '/v1/api/admin/maintenance/requests/' + requestId + '/ready',
    f.staff.id,
    { expectedRevision: 2 },
  ).expect(200);
  await postAs(orders + '/convert', f.staff.id, {
    requestId,
    expectedRevision: 3,
    brief: 'Check property condition',
  }).expect(409);
  await expect(
    prisma.maintenanceRequest.create({
      data: {
        origin: 'INSPECTION',
        propertyId: f.property.id,
        submitterId: f.staff.id,
        submissionKey: randomUUID(),
        fingerprint: randomUUID(),
        title: 'Bypass attempt',
        description: 'Missing referral',
        category: 'OTHER',
      },
    }),
  ).rejects.toThrow();
  expect(
    (await prisma.unit.findUniqueOrThrow({ where: { id: f.unit.id } })).status,
  ).toBe(originalStatus);
  expect(
    await Promise.all([
      prisma.lease.count(),
      prisma.workOrder.count(),
      prisma.workOrderVendorEngagement.count(),
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
    ]),
  ).toEqual(before);
});

it('blocks a moved target and serializes inspection start against assignment revocation', async () => {
  const f = await inspectionFixture();
  const other = await fixture();
  await prisma.unit.update({
    where: { id: f.unit.id },
    data: { propertyId: other.property.id },
  });
  await f.execute({ action: 'START', expectedRevision: 0 }).expect(409);
  await prisma.unit.update({
    where: { id: f.unit.id },
    data: { propertyId: f.property.id },
  });
  const result = await duringVendorRevocation(
    () =>
      postAs(assignments + '/' + f.grant.id + '/revoke', f.staff.id, {
        reason: 'Assignment revoked',
      }),
    'WORK_ASSIGNMENT_REVOKED',
    () => f.execute({ action: 'START', expectedRevision: 0 }),
    'SELECT id FROM property_management_assignments%',
  );
  expect(result).toBe(404);
  expect(
    await prisma.inspection.findUniqueOrThrow({
      where: { id: f.scheduled.id },
    }),
  ).toMatchObject({ status: 'SCHEDULED', revision: 0 });
  await getAs(f.path, f.inspector.id).expect(404);
});

it('allows normal unit work-order conversion for an inspection-origin request without inventing a tenancy', async () => {
  const f = await inspectionFixture();
  const query = {
    propertyId: f.property.id,
    startsAt: f.booking.startsAt,
    endsAt: f.booking.endsAt,
  };
  const choices = (
    await getAs(inspections + '/eligible-inspectors', f.staff.id)
      .query(query)
      .expect(200)
  ).body.items;
  expect(choices).toMatchObject([{ id: f.grant.id, staffRole: 'CARETAKER' }]);
  await getAs(inspections + '/eligible-inspectors', f.inspector.id)
    .query(query)
    .expect(404);
  await f.execute({ action: 'START', expectedRevision: 0 }).expect(200);
  const defect = (await f.finding(1, 'Valve defective').expect(201)).body
    .finding;
  await f.execute({ action: 'SUBMIT', expectedRevision: 2 }).expect(200);
  await f
    .execute({ action: 'FINALISE', expectedRevision: 3 }, f.staff.id)
    .expect(200);
  const result = (
    await postAs(f.path + '/referrals', f.staff.id, {
      expectedRevision: 4,
      findingId: defect.id,
      title: 'Check the valve',
      description: 'Inspect the isolation valve',
      category: 'PLUMBING',
    }).expect(201)
  ).body;
  const staffPath = '/v1/api/admin/maintenance/requests/' + result.requestId;
  await postAs(staffPath + '/review', f.staff.id, {
    expectedRevision: 0,
  }).expect(200);
  await postAs(staffPath + '/approve', f.staff.id, {
    expectedRevision: 1,
  }).expect(200);
  await postAs(staffPath + '/ready', f.staff.id, {
    expectedRevision: 2,
  }).expect(200);
  const order = (
    await postAs(orders + '/convert', f.staff.id, {
      requestId: result.requestId,
      expectedRevision: 3,
      brief: 'Service the isolation valve',
    }).expect(201)
  ).body;
  expect(order).toMatchObject({
    unitId: f.unit.id,
    propertyId: f.property.id,
    status: 'OPEN',
  });
  await expect(
    prisma.maintenanceRequest.findUniqueOrThrow({
      where: { id: result.requestId },
    }),
  ).resolves.toMatchObject({
    origin: 'INSPECTION',
    unitId: f.unit.id,
    tenantId: null,
    leaseId: null,
  });
});

const dashboard = '/v1/api/operations/dashboard';
const metricQueue = (
  actor: string,
  propertyId: string,
  metric: string,
  cursor?: string,
) =>
  getAs(dashboard + '/queues/' + metric, actor).query({
    propertyId,
    ...(cursor ? { cursor } : {}),
  });

it('counts and pages the same scoped snapshot and uses a strict recorded deadline boundary', async () => {
  const f = await vendorFixture();
  const e = (await f.engage().expect(201)).body;
  await f.change(e.id, { action: 'DISPATCH', expectedRevision: 0 }).expect(200);
  const due = new Date(f.plan.endsAt).getTime();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (const [offset, expected] of [
      [-1, 0],
      [0, 0],
      [1, 1],
    ]) {
      vi.setSystemTime(new Date(due + offset));
      const result = await getAs(dashboard, f.staff.id)
        .query({ propertyId: f.property.id })
        .expect(200);
      expect(result.headers['cache-control']).toBe('private, no-store');
      expect(result.body.asOf).toBe(new Date(due + offset).toISOString());
      const { work, vendor } = result.body.panels;
      expect(work.work_overdue.total).toBe(expected);
      expect(work.work_overdue.items).toHaveLength(expected);
      expect(vendor.vendor_overdue.total).toBe(expected);
      expect(vendor.vendor_overdue.items).toHaveLength(expected);
      expect(vendor.vendor_review.total).toBe(offset < 0 ? 0 : 1);
      expect(vendor.closure_blockers.total).toBe(1);
      expect(vendor.closure_blockers.items[0].id).toBe(f.order.id);
    }
  } finally {
    vi.useRealTimers();
  }
  const response = await metricQueue(
    f.staff.id,
    f.property.id,
    'workload',
  ).expect(200);
  const workload = response.body.panels.work.workload;
  expect(workload.total).toBe(1);
  expect(workload.byStatus).toEqual({ SCHEDULED: 1 });
  expect(Object.keys(workload.items[0]).sort()).toEqual([
    'dueAt',
    'id',
    'propertyId',
    'reviewSince',
    'sortAt',
    'status',
  ]);
});

it('intersects each panel capability, isolates filters and cursors, and limits caretakers to assigned records', async () => {
  const f = await vendorFixture();
  const other = await vendorFixture();
  await f
    .approve(f.manager.id, 'PROPERTY_MANAGER', [
      'READ',
      'ASSIGN',
      'VENDOR_MANAGE',
    ])
    .expect(201);
  await getAs(dashboard, f.resident.id).expect(403);
  const land = await account('LANDLORD');
  await getAs(dashboard, land.id).expect(403);
  const snapshot = (await getAs(dashboard, f.manager.id).expect(200)).body;
  expect(Object.keys(snapshot.panels)).toEqual(['work']);
  expect(snapshot.panels.work.workload.total).toBe(1);
  await getAs(dashboard, f.manager.id)
    .query({ propertyId: other.property.id })
    .expect(404);
  await metricQueue(
    f.manager.id,
    f.property.id,
    'workload',
    other.order.id,
  ).expect(404);
  await metricQueue(f.manager.id, f.property.id, 'maintenance_triage').expect(
    404,
  );
  await metricQueue(f.manager.id, f.property.id, 'vendor_open').expect(404);
  const third = await prisma.maintenanceRequest.create({
    data: {
      tenantId: f.source.tenantId,
      leaseId: f.source.leaseId,
      unitId: f.unit.id,
      propertyId: f.property.id,
      submitterId: f.resident.id,
      bindingRevision: 0,
      identityRevision: 0,
      episode: {},
      submissionKey: randomUUID(),
      fingerprint: randomUUID(),
      status: 'READY_FOR_WORK_ORDER',
      revision: 3,
      title: 'Other assignment',
      description: 'Private notes',
      category: 'PLUMBING',
    },
  });
  await postAs(orders + '/convert', f.staff.id, {
    requestId: third.id,
    expectedRevision: 3,
    brief: 'Different job',
  }).expect(201);
  const worker = (
    await getAs(dashboard, f.caretaker.id)
      .query({ propertyId: f.property.id })
      .expect(200)
  ).body;
  expect(worker.panels.work.workload.total).toBe(1);
  expect(worker.panels.work.workload.items[0].id).toBe(f.order.id);
  expect(worker.panels.maintenance).toBeUndefined();
  await f.engage().expect(201);
  const workerWithVendor = (
    await getAs(dashboard, f.caretaker.id)
      .query({ propertyId: f.property.id })
      .expect(200)
  ).body;
  expect(workerWithVendor.panels.vendor.vendor_open.total).toBe(1);
  expect(workerWithVendor.panels.vendor.closure_blockers).toBeUndefined();
  expect(JSON.stringify(workerWithVendor)).not.toMatch(
    /Sensitive tenant|Private notes|Protected scope|private@example|estimate|ledger|tenantId/,
  );
  const staff = (
    await getAs(dashboard, f.staff.id)
      .query({ propertyId: f.property.id })
      .expect(200)
  ).body;
  expect(staff.panels.work.workload.total).toBe(2);
  expect(staff.panels.work.reassignment.total).toBe(1);
  const firstPage = (
    await metricQueue(f.manager.id, f.property.id, 'workload')
      .query({ limit: 1 })
      .expect(200)
  ).body.panels.work.workload;
  expect(firstPage.total).toBe(2);
  expect(firstPage.items).toHaveLength(1);
  const secondPage = (
    await metricQueue(
      f.manager.id,
      f.property.id,
      'workload',
      firstPage.nextCursor,
    )
      .query({ limit: 1 })
      .expect(200)
  ).body.panels.work.workload;
  expect(secondPage.total).toBe(2);
  expect(secondPage.items).toHaveLength(1);
  expect(secondPage.items[0].id).not.toBe(firstPage.items[0].id);
  expect(secondPage.nextCursor).toBeNull();
});

it('discards a buffered scoped response after revocation, identity restoration, expiry or supersession', async () => {
  async function whileBuffered(
    change: (
      f: Awaited<ReturnType<typeof vendorFixture>>,
      grantId: string,
    ) => Promise<void>,
    endsAt?: string,
  ) {
    const f = await vendorFixture();
    const approved = (
      await f
        .approve(
          f.manager.id,
          'PROPERTY_MANAGER',
          ['READ'],
          endsAt ? { endsAt } : {},
        )
        .expect(201)
    ).body;
    const real = prisma.$transaction.bind(prisma);
    const wrapper = async (
      fn: Parameters<typeof real>[0],
      options?: Parameters<typeof real>[1],
    ) => {
      const buffered = await Reflect.apply(real, prisma, [fn, options]);
      await change(f, approved.id);
      return buffered;
    };
    const spy = vi
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce(wrapper as typeof prisma.$transaction);
    try {
      const response = await getAs(dashboard, f.manager.id)
        .query({ propertyId: f.property.id })
        .expect(409);
      expect(response.body).not.toHaveProperty('panels');
    } finally {
      spy.mockRestore();
    }
  }
  await whileBuffered(async (f, id) => {
    await postAs(assignments + '/' + id + '/revoke', f.staff.id, {
      reason: 'Revoked during response',
    }).expect(204);
  });
  await whileBuffered(async (f) => {
    await prisma.user.update({
      where: { id: f.manager.id },
      data: { supabaseId: randomUUID() },
    });
    await prisma.user.update({
      where: { id: f.manager.id },
      data: { supabaseId: f.manager.id },
    });
  });
  await whileBuffered(async (f, id) => {
    await f
      .approve(f.manager.id, 'PROPERTY_MANAGER', ['READ'], { supersedesId: id })
      .expect(201);
  });
  const expiration = timestamp(10);
  try {
    await whileBuffered(async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(expiration));
    }, expiration);
  } finally {
    vi.useRealTimers();
  }
});

it('counts only latest finalised defects and separates unitless referrals from convertible work', async () => {
  const f = await inspectionFixture('CARETAKER', 'PROPERTY');
  await f.execute({ action: 'START', expectedRevision: 0 }).expect(200);
  await f.finding(1, 'First defect revision').expect(201);
  const latest = (await f.finding(2, 'Latest defect revision').expect(201)).body
    .finding;
  await f.execute({ action: 'SUBMIT', expectedRevision: 3 }).expect(200);
  await f
    .execute({ action: 'FINALISE', expectedRevision: 4 }, f.staff.id)
    .expect(200);
  const before = (
    await metricQueue(f.staff.id, f.property.id, 'unreferred_defects').expect(
      200,
    )
  ).body.panels.inspection.unreferred_defects;
  expect(before.total).toBe(1);
  expect(before.items.map((row: { id: string }) => row.id)).toEqual([
    latest.id,
  ]);
  const ref = (
    await postAs(f.path + '/referrals', f.staff.id, {
      expectedRevision: 5,
      findingId: latest.id,
      title: 'Check common valve',
      description: 'Approved remediation summary',
      category: 'PLUMBING',
    }).expect(201)
  ).body;
  const base = '/v1/api/admin/maintenance/requests/' + ref.requestId;
  await postAs(base + '/review', f.staff.id, { expectedRevision: 0 }).expect(
    200,
  );
  await postAs(base + '/approve', f.staff.id, { expectedRevision: 1 }).expect(
    200,
  );
  await postAs(base + '/ready', f.staff.id, { expectedRevision: 2 }).expect(
    200,
  );
  const fingerprint = () =>
    Promise.all([
      prisma.auditLog.count(),
      prisma.inspectionEvent.count(),
      prisma.maintenanceRequestEvent.count(),
      prisma.workOrderEvent.count(),
      prisma.vendorEngagementEvent.count(),
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
    ]);
  const counts = await fingerprint();
  const after = (
    await getAs(dashboard, f.staff.id)
      .query({ propertyId: f.property.id })
      .expect(200)
  ).body.panels;
  expect(after.inspection.unreferred_defects.total).toBe(0);
  expect(after.maintenance.unitless_referrals.total).toBe(1);
  expect(after.maintenance.ready_without_order.total).toBe(2);
  expect(after.maintenance.ready_convertible.total).toBe(1);
  expect(await fingerprint()).toEqual(counts);
});

it('keeps overview panels in one snapshot while a later queue sees newly converted work', async () => {
  const f = await fixture();
  const real = prisma.$transaction.bind(prisma);
  let converted = false;
  const wrapper = async (
    fn: (
      tx: import('@prisma/client').Prisma.TransactionClient,
    ) => Promise<unknown>,
    options: unknown,
  ) =>
    Reflect.apply(real, prisma, [
      async (tx: import('@prisma/client').Prisma.TransactionClient) =>
        fn(
          new Proxy(tx, {
            get(target, key, receiver) {
              if (key !== '$queryRaw')
                return Reflect.get(target, key, receiver);
              return async (
                strings: TemplateStringsArray,
                ...params: unknown[]
              ) => {
                const result = await target.$queryRaw(strings, ...params);
                if (!converted && strings[0]?.includes('WITH eligible AS')) {
                  converted = true;
                  await f.convert().expect(201);
                }
                return result;
              };
            },
          }),
        ),
      options,
    ]);
  const spy = vi
    .spyOn(prisma, '$transaction')
    .mockImplementationOnce(wrapper as typeof prisma.$transaction);
  try {
    const snapshot = (
      await getAs(dashboard, f.staff.id)
        .query({ propertyId: f.property.id })
        .expect(200)
    ).body;
    expect(converted).toBe(true);
    expect(snapshot.panels.maintenance.ready_without_order.total).toBe(1);
    expect(snapshot.panels.maintenance.ready_without_order.items).toHaveLength(
      1,
    );
    expect(snapshot.panels.work.workload.total).toBe(0);
  } finally {
    spy.mockRestore();
  }
  const later = (
    await metricQueue(f.staff.id, f.property.id, 'workload').expect(200)
  ).body.panels.work.workload;
  expect(later.total).toBe(1);
  expect(later.items).toHaveLength(1);
});

it('waits for the revocation lock before authorizing a buffered dashboard response', async () => {
  const f = await vendorFixture();
  const manager = (
    await f.approve(f.manager.id, 'PROPERTY_MANAGER', ['READ']).expect(201)
  ).body;
  const status = await duringVendorRevocation(
    () =>
      postAs(assignments + '/' + manager.id + '/revoke', f.staff.id, {
        reason: 'Portfolio access revoked',
      }),
    'WORK_ASSIGNMENT_REVOKED',
    () => getAs(dashboard, f.manager.id).query({ propertyId: f.property.id }),
    'SELECT id FROM property_management_assignments%',
  );
  expect(status).toBe(409);
});

it('scopes calendar rows before display and applies Nairobi day boundaries and status filters', async () => {
  const f = await vendorFixture();
  const other = await vendorFixture();
  const path = '/v1/api/operations/calendar';
  const query = { from: '2026-12-09', until: '2026-12-10', kind: 'work_order' };
  const beginsBeforeMidnight = new Date('2026-12-08T20:30:00.000Z');
  await prisma.workOrder.update({
    where: { id: f.order.id },
    data: { revision: { increment: 1 }, scheduledStart: beginsBeforeMidnight, scheduledEnd: new Date('2026-12-08T22:00:00.000Z') },
  });
  await prisma.workOrder.update({
    where: { id: other.order.id },
    data: { revision: { increment: 1 }, scheduledStart: beginsBeforeMidnight, scheduledEnd: new Date('2026-12-08T22:00:00.000Z') },
  });
  const calendar = (actor: string, extra = {}) => getAs(path, actor).query({ ...query, ...extra });
  const scoped = await calendar(f.caretaker.id).expect(200);
  expect(scoped.headers['cache-control']).toBe('private, no-store');
  expect(scoped.body).toEqual({ items: [expect.objectContaining({
    id: f.order.id,
    kind: 'work_order',
    startsAt: beginsBeforeMidnight.toISOString(),
  })], nextCursor: null });
  expect(Object.keys(scoped.body.items[0]).sort()).toEqual([
    'building', 'endsAt', 'id', 'kind', 'property', 'startsAt', 'status', 'unit',
  ]);
  expect((await calendar(f.caretaker.id, { propertyId: other.property.id }).expect(200)).body.items).toEqual([]);
  expect((await calendar(f.caretaker.id, { propertyId: randomUUID() }).expect(200)).body.items).toEqual([]);
  expect((await calendar(f.caretaker.id, { status: 'cancelled' }).expect(200)).body.items).toEqual([]);
  await calendar(f.resident.id).expect(403);
  await calendar(f.staff.id, { until: '2027-01-21' }).expect(400);
  await calendar(f.staff.id, { until: '2027-01-20' }).expect(200);
  await prisma.workOrder.update({
    where: { id: f.order.id },
    data: { revision: { increment: 1 }, scheduledEnd: new Date('2026-12-08T21:00:00.000Z') },
  });
  expect((await calendar(f.caretaker.id).expect(200)).body.items).toEqual([]);
});

it('removes a cancelled inspection from the default calendar and hides it after scope revocation', async () => {
  const f = await inspectionFixture();
  const path = '/v1/api/operations/calendar';
  const range = { from: '2026-12-09', until: '2026-12-10', kind: 'inspection' };
  await prisma.inspection.update({
    where: { id: f.scheduled.id },
    data: { revision: { increment: 1 }, startsAt: new Date('2026-12-09T01:00:00Z'), endsAt: new Date('2026-12-09T02:00:00Z') },
  });
  const read = (status?: string) => getAs(path, f.inspector.id).query({ ...range, ...(status ? { status } : {}) });
  expect((await read().expect(200)).body.items).toEqual([
    expect.objectContaining({ kind: 'inspection', id: f.scheduled.id, status: 'SCHEDULED' }),
  ]);
  await f.execute({ action: 'CANCEL', expectedRevision: 1, reason: 'Synthetic calendar cancellation' }, f.staff.id).expect(200);
  expect((await read().expect(200)).body.items).toEqual([]);
  expect((await read('cancelled').expect(200)).body.items).toEqual([
    expect.objectContaining({ id: f.scheduled.id, status: 'CANCELLED' }),
  ]);
  await postAs(assignments + '/' + f.grant.id + '/revoke', f.staff.id, {
    reason: 'Synthetic calendar scope ended',
  }).expect(204);
  expect((await read('all').expect(200)).body.items).toEqual([]);
});

it('commits a work-order assignment and its audit event after a delayed audit write', async () => {
  const f = await fixture();
  const order = (await f.convert().expect(201)).body;
  const assignment = (await f.approve().expect(201)).body;
  const realAudit = auditService.logInTransaction.bind(auditService);
  const audit = vi.spyOn(auditService, 'logInTransaction').mockImplementation(
    async (tx, event) => {
      if (event.entityId === order.id && event.action === 'WORK_ORDER_ASSIGN') {
        // Reproduce a transaction that outlives Prisma's five-second default.
        await new Promise<void>((resolve) => setTimeout(resolve, 5200));
      }
      return realAudit(tx, event);
    },
  );

  try {
    await action(order.id, f.staff.id, {
      action: 'ASSIGN',
      expectedRevision: 0,
      assignmentId: assignment.id,
    }).expect(200);

    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: order.id } }))
      .toMatchObject({ assignmentId: assignment.id, revision: 1 });
    expect(await prisma.workOrderEvent.count({
      where: { workOrderId: order.id, kind: 'ASSIGN', revision: 1 },
    })).toBe(1);
    expect(await prisma.auditLog.count({
      where: { entityId: order.id, action: 'WORK_ORDER_ASSIGN', userId: f.staff.id },
    })).toBe(1);
  } finally {
    audit.mockRestore();
  }
}, 20000);

it('issues an immutable Annex 1 handover, keeps funds separate and completes tenant and agency signatures', async () => {
  vi.stubEnv('HANDOVER_UAT_ENABLED', 'true');
  vi.stubEnv('UAT_MODE', 'true');
  vi.stubEnv('VERCEL', '');
  const base = '/v1/api/inspection-handovers';
  const f = await fixture();
  const reviewer = await account('ADMIN');
  const finance = await account('FINANCE_OFFICER');
  const outsider = await account('TENANT');
  vi.stubEnv('HANDOVER_UAT_AGENCY_USER_ID', reviewer.id);
  try {
    const lease = await prisma.lease.update({where: {id: f.source.leaseId!},
      data: { status: 'ACTIVE', moveInDate: new Date('2026-01-01') } });
    const grant = (await f.approve(f.caretaker.id, 'CARETAKER', ['READ','INSPECTION_READ','INSPECTION_EXECUTE']).expect(201)).body;
    const template = (await postAs(inspectionTemplates, f.staff.id, {
      templateKey: 'property-inspection-annex-1', version: 1,
      title: 'Annex 1 premises condition', items: [{ key: 'door', label: 'Door and window system', required: true }],
    }).expect(201)).body;
    const inspection = (await postAs(inspections, f.staff.id, {
      propertyId: f.property.id, target: { type: 'UNIT', id: f.unit.id },
      templateVersionId: template.id, assignmentId: grant.id, startsAt: timestamp(1), endsAt: timestamp(20),
    }).expect(201)).body;
    const inspectionPath = inspections + '/' + inspection.id;
    await postAs(inspectionPath + '/actions', f.caretaker.id, { action: 'START', expectedRevision: 0 }).expect(200);
    await postAs(inspectionPath + '/findings/door', f.caretaker.id, {
      expectedRevision: 1, finding: { condition: 'DEFECT', severity: 'HIGH', summary: 'Synthetic cracked latch' },
    }).expect(201);
    await postAs(inspectionPath + '/actions', f.caretaker.id, { action: 'SUBMIT', expectedRevision: 2 }).expect(200);
    await postAs(inspectionPath + '/actions', f.staff.id, { action: 'FINALISE', expectedRevision: 3 }).expect(200);
    const prepared = {
      inspectionId: inspection.id, leaseReference: lease.reference, kind: 'MOVE_IN',
      deposit: { amountMinor: 15000, paidOn: '2026-01-01', reference: 'SYNTHETIC-DEPOSIT-01' },
      goodwill: { amountMinor: 5000, paidOn: '2026-01-01', reference: 'SYNTHETIC-GOODWILL-01', payer: 'Test tenant', payee: 'Test landlord' },
    };
    const ledgerCounts = async () => Promise.all([prisma.payment.count(),prisma.rentCharge.count(),prisma.depositMovement.count()]);
    const baseline = await ledgerCounts();
    await getAs(base + '/lease-options?inspectionId=' + inspection.id, f.caretaker.id).expect(200).expect(({ body }) => {
      expect(body.options).toEqual([{ id: lease.reference, label: lease.reference }]);
    });
    const first = (await postAs(base, f.caretaker.id, prepared).expect(201)).body;
    const act = (id: string, actor: string, action: string, extra: object = {}) =>
      postAs(base + '/' + id + '/actions', actor, { action, ...extra });
    const list = async (actor: string) => (await getAs(base,actor).expect(200)).body.items;
    expect(await list(f.resident.id)).toEqual([]);
    expect(await list(f.caretaker.id)).toMatchObject([{ id: first.id }]);
    await act(first.id,f.staff.id,'ISSUE').expect(409);
    await act(first.id,finance.id,'VERIFY_FUNDS').expect(200);
    const issued = (await act(first.id,f.staff.id,'ISSUE').expect(200)).body;
    await getAs(base + '/notifications',f.resident.id).expect(200,{ count: 1 });
    expect(await list(outsider.id)).toEqual([]);
    await getAs(base + '/' + first.id + '/document',outsider.id).expect(404);
    await getAs(base + '/' + first.id + '/document',f.resident.id).expect(200).expect('Content-Type', /pdf/);
    await act(first.id,f.resident.id,'ACKNOWLEDGE',{hash:'0'.repeat(64),response:'AGREE'}).expect(409);
    await act(first.id,f.resident.id,'ACKNOWLEDGE',{
      hash:issued.documentHash,response:'CONCERN',itemKeys:['door'],comment:'Synthetic disputed latch',
    }).expect(200);
    await getAs(base + '/notifications',f.resident.id).expect(200,{ count: 0 });
    const strokes = [[[0.1,0.1],[0.8,0.6]]];
    await act(first.id,f.resident.id,'SIGN_TENANT',{hash:issued.documentHash,consent:true,strokes}).expect(409);
    const second = (await postAs(base,f.caretaker.id,{...prepared,correction:'Synthetic concern reviewed on site.'}).expect(201)).body;
    expect(second.version).toBe(2);
    await act(second.id,finance.id,'VERIFY_FUNDS').expect(200);
    const updated = (await act(second.id,f.staff.id,'ISSUE').expect(200)).body;
    expect(updated.documentHash).not.toBe(issued.documentHash);
    const sign = {hash:updated.documentHash,consent:true,strokes};
    await act(second.id,f.resident.id,'ACKNOWLEDGE',{hash:updated.documentHash,response:'AGREE'}).expect(200);
    await act(second.id,reviewer.id,'SIGN_AGENCY',sign).expect(409);
    await act(second.id,f.resident.id,'SIGN_TENANT',sign).expect(200);
    await act(second.id,f.staff.id,'SIGN_AGENCY',sign).expect(403);
    const finished = (await act(second.id,reviewer.id,'SIGN_AGENCY',sign).expect(200)).body;
    expect(finished.documentHash).not.toBe(updated.documentHash);
    const signed = await getAs(base + '/' + second.id + '/document?copy=signed',f.resident.id).expect(200).expect('Content-Type', /pdf/);
    expect(signed.body.subarray(0,4).toString()).toBe('%PDF');
    expect(await list(f.resident.id)).toMatchObject([
      { id:second.id, signedHash:finished.documentHash, deposit:{ amountMinor:15000 }, goodwill:{ amountMinor:5000 } },
      { id:first.id, current:false, acknowledgement:{ response:'CONCERN' } },
    ]);
    expect(await ledgerCounts()).toEqual(baseline);
    expect(await prisma.auditLog.count({where:{entityId:second.id, action:'INSPECTION_HANDOVER_SIGN_AGENCY'}})).toBe(1);
    await expect(prisma.inspectionHandoverVersion.update({where:{id:second.id},data:{snapshot:{}}})).rejects.toThrow();
    vi.stubEnv('HANDOVER_UAT_ENABLED', 'false');
    await getAs(base,f.staff.id).expect(404);
  } finally { vi.unstubAllEnvs(); }
}, 25000);
