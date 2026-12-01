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
