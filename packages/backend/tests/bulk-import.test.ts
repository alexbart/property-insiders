import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';
import { csvColumns, makeWorkbook, type ImportRow, type Sheet } from '../src/modules/bulk-import/formats';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));

it.each(['csv', 'xlsx'] as const)('imports %s atomically and blocks a duplicate, keeping leases as drafts', async (format) => {
  await authorizationService.seedRolesAndPermissions();
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
  const token = randomUUID();
  const actor = await prisma.user.create({
    data: { email: token + '@example.test', supabaseId: token, userRoles: { create: { roleId: role.id } } },
  });
  const plot = 'Synthetic Plot ' + token;
  const owner = 'Synthetic Owner ' + token;
  const row = (sheet: Sheet, fields: Record<string, string>): ImportRow => ({ sheet, fields, location: 'fixture' });
  const rows = [
    row('Properties', { key: 'plot', name: plot, type: 'APARTMENT', classification: 'RESIDENTIAL' }),
    row('Landlords', { key: 'owner', name: owner, type: 'INDIVIDUAL', identification: format === 'csv' ? '' : token }),
    row('Ownership', { propertyKey: 'plot', landlordKey: 'owner', percentage: '100', startDate: '2026-01-01' }),
    row('Units', { key: 'unit', propertyKey: 'plot', reference: 'SYNTHETIC/1', unitType: 'BEDSITTER', monthlyRent: '4000' }),
    row('Tenants', { key: 'tenant', firstName: 'Synthetic', lastName: 'Tenant', phoneNumber: '+2547' + String(parseInt(token.slice(0, 8), 16) % 100000000).padStart(8, '0') }),
    row('Leases', { unitKey: 'unit', tenantKey: 'tenant', leaseType: 'PERIODIC', startDate: '2026-01-01',
      monthlyRent: '4000', depositAmount: '0', rentDueDay: '1' }),
  ];
  const file = async (data: ImportRow[]) => format === 'xlsx' ? makeWorkbook(data) : Buffer.from([
    csvColumns.join(','),
    ...data.map(({ sheet, fields }) => csvColumns.map((column) => column === 'sheet' ? sheet : fields[column] ?? '').join(',')),
  ].join('\r\n'));
  const api = request(createApp());
  const upload = (action: string, bytes: Buffer) => api.post(`/v1/api/bulk-import/${action}/${format}`)
    .set('x-test-user', actor.id).set('Content-Type', 'application/octet-stream').send(bytes);
  const invalid = await file([...rows.slice(0, -1), row('Leases', { ...rows[5]!.fields, unitKey: 'missing' })]);
  await upload('apply', invalid).expect(400);
  expect(await prisma.property.count({ where: { name: plot } })).toBe(0);
  const good = await file(rows);
  const preview = await upload('preview', good).expect(200);
  expect(preview.body.issues).toEqual([]);
  expect(await prisma.property.count({ where: { name: plot } })).toBe(0);
  await upload('apply', good).expect(201);
  await upload('apply', good).expect(409);
  expect(await prisma.property.count({ where: { name: plot } })).toBe(1);
  const leases = await prisma.lease.findMany({ where: { unit: { property: { name: plot } } }, include: { unit: true, tenant: true } });
  expect(leases).toHaveLength(1);
  expect(await prisma.landlord.findFirstOrThrow({ where: { name: owner } }))
    .toMatchObject({ identification: format === 'csv' ? null : token });
  expect(leases[0]).toMatchObject({ status: 'DRAFT', unit: { reference: 'SYNTHETIC/1' }, tenant: { firstName: 'Synthetic' } });
}, 30000);
