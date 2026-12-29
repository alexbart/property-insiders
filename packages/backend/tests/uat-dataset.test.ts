import { PrismaClient } from '@prisma/client';
import { expect, it } from 'vitest';
import { approvedServerAddresses, approvedUrl, requireConfirmation } from '../src/scripts/uat/guard';
import { applyDataset } from '../src/scripts/uat/dataset';

it('rejects production, the development database, nonloopback and alternate schemas', () => {
  expect(approvedUrl('postgresql://localhost/property_insiders_uat?schema=public', 'true', 'development')).toContain('property_insiders_uat');
  for (const endpoint of [
    'postgresql://localhost/property_insiders',
    'postgresql://localhost/property_insiders_uat?schema=other',
    'postgresql://db.example.invalid/property_insiders_uat',
    'postgresql://localhost/property_insiders_uat?host=other',
  ]) expect(() => approvedUrl(endpoint, 'true', 'development')).toThrow();
  expect(() => approvedUrl('postgresql://localhost/property_insiders_uat', 'true', 'production')).toThrow();
  expect(() => approvedUrl('postgresql://localhost/property_insiders_uat', undefined, 'development')).toThrow();
  expect(() => requireConfirmation('reset', ['seed:kenya-portfolio-v1'])).toThrow();
});

it('requires an exact private Docker address and keeps loopback as the default', () => {
  expect(approvedServerAddresses()).toEqual(['127.0.0.1', '::1']);
  expect(approvedServerAddresses('172.18.0.5')).toEqual(['172.18.0.5']);
  for (const address of ['172.32.0.5', '8.8.8.8', '172.18.0.0/16', 'docker-host', '']) {
    expect(() => approvedServerAddresses(address)).toThrow(/exact private/);
  }
});

const fixture = process.env['UAT_FIXTURE_DATABASE_URL'];
it.skipIf(!fixture)('seeds once, verifies relationships, resets only the untouched dataset and rejects unrelated records', async () => {
  const url = new URL(fixture!);
  if (url.pathname !== '/property_insiders_uat_fixture' || url.hostname !== '127.0.0.1') throw new Error('Expected disposable fixture database');
  const db = new PrismaClient({ datasourceUrl: fixture! });
  const target = 'property_insiders_uat_fixture';
  const bridgeAddress = process.env['UAT_FIXTURE_DOCKER_SERVER_IP'];
  try {
    await expect(applyDataset(db, 'seed', target, '192.168.255.254')).rejects.toThrow(/identity/);
    await expect(applyDataset(db, 'seed')).rejects.toThrow(/identity/);
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/marker/);
    await applyDataset(db, 'seed', target, bridgeAddress);
    expect(await applyDataset(db, 'seed', target, bridgeAddress)).toContain('already installed');
    expect(await db.property.count()).toBe(5);
    expect(await db.unit.count()).toBe(60);
    expect(await db.vendor.count()).toBe(6);
    expect(await db.tenant.count()).toBe(40);
    expect(await db.landlord.count()).toBe(4);
    expect(await db.ownershipShare.count()).toBe(6);
    expect(await db.lease.count()).toBe(45);
    expect(await db.lease.count({ where: { status: 'ACTIVE', unit: { status: 'OCCUPIED' } } })).toBe(40);
    const ownership = await db.ownershipShare.findMany({ where: { endDate: { not: null } } });
    expect(ownership).toHaveLength(1);
    const prior = ownership[0]!;
    const next = await db.ownershipShare.findFirstOrThrow({ where: { propertyId: prior.propertyId, endDate: null } });
    expect(next.landlordId).not.toBe(prior.landlordId);
    expect(next.startDate.getTime() - prior.endDate!.getTime()).toBe(86_400_000);
    const renewals = await db.lease.findMany({ where: { previousLeaseId: { not: null } }, include: { previousLease: true } });
    expect(renewals).toHaveLength(5);
    for (const lease of renewals) {
      expect(lease.previousLease).toMatchObject({ tenantId: lease.tenantId, unitId: lease.unitId, status: 'EXPIRED' });
      expect(lease.startDate.getTime() - lease.previousLease!.endDate!.getTime()).toBe(86_400_000);
    }
    await db.$executeRaw`CREATE TABLE public."UAT identifier ""probe" (value integer)`;
    // The changed table inventory must block reset, even when the table is empty.
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/inventory changed/);
    await db.$executeRaw`DROP TABLE public."UAT identifier ""probe"`;
    await db.$executeRaw`CREATE TABLE pi_auth.unexpected(value integer)`;
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/Unexpected authentication/);
    await db.$executeRaw`DROP TABLE pi_auth.unexpected`;
    await db.$executeRaw`INSERT INTO pi_auth.login_limits VALUES ('fixture',1,now())`;
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/authentication data/);
    expect(await db.property.count()).toBe(5);
    await db.$executeRaw`DELETE FROM pi_auth.login_limits WHERE bucket='fixture'`;
    await db.$executeRaw`INSERT INTO pi_auth.mail_queue(id,token_hash,payload) VALUES(gen_random_uuid(),'fixture','')`;
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/authentication data/);
    await db.$executeRaw`DELETE FROM pi_auth.mail_queue WHERE token_hash='fixture'`;
    await applyDataset(db, 'reset', target, bridgeAddress);
    expect(await db.property.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
    await db.property.create({ data: { name: 'Unrelated record', reference: 'UNRELATED' } });
    await expect(applyDataset(db, 'seed', target, bridgeAddress)).rejects.toThrow(/existing/);
    expect(await db.property.count()).toBe(1);
    await db.property.delete({ where: { reference: 'UNRELATED' } });
    await applyDataset(db, 'seed', target, bridgeAddress);
    await db.property.create({ data: { name: 'Unrelated record', reference: 'UNRELATED' } });
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/inventory changed/);
    expect(await db.property.count()).toBe(6);
    await db.property.delete({ where: { reference: 'UNRELATED' } });
    await db.property.update({ where: { reference: 'UAT-P-001' }, data: { name: 'Edited demo property' } });
    await expect(applyDataset(db, 'reset', target, bridgeAddress)).rejects.toThrow(/inventory changed/);
    expect(await db.property.count()).toBe(5);
  } finally {
    await db.$disconnect();
  }
}, 60000);
