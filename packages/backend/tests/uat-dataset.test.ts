import { PrismaClient } from '@prisma/client';
import { expect, it } from 'vitest';
import { approvedUrl, requireConfirmation } from '../src/scripts/uat/guard';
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

const fixture = process.env['UAT_FIXTURE_DATABASE_URL'];
it.skipIf(!fixture)('seeds once, verifies relationships, resets only the untouched dataset and rejects unrelated records', async () => {
  const url = new URL(fixture!);
  if (url.pathname !== '/property_insiders_uat_fixture' || url.hostname !== '127.0.0.1') throw new Error('Expected disposable fixture database');
  const db = new PrismaClient({ datasourceUrl: fixture! });
  const target = 'property_insiders_uat_fixture';
  try {
    await expect(applyDataset(db, 'seed')).rejects.toThrow(/identity/);
    await expect(applyDataset(db, 'reset', target)).rejects.toThrow(/marker/);
    await applyDataset(db, 'seed', target);
    expect(await applyDataset(db, 'seed', target)).toContain('already installed');
    expect(await db.property.count()).toBe(5);
    expect(await db.unit.count()).toBe(60);
    expect(await db.vendor.count()).toBe(6);
    expect(await db.tenant.count()).toBe(40);
    expect(await db.landlord.count()).toBe(4);
    expect(await db.ownershipShare.count()).toBe(6);
    expect(await db.lease.count()).toBe(45);
    expect(await db.lease.count({ where: { status: 'ACTIVE', unit: { status: 'OCCUPIED' } } })).toBe(40);
    await applyDataset(db, 'reset', target);
    expect(await db.property.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
    await db.property.create({ data: { name: 'Unrelated record', reference: 'UNRELATED' } });
    await expect(applyDataset(db, 'seed', target)).rejects.toThrow(/existing/);
    expect(await db.property.count()).toBe(1);
    await db.property.delete({ where: { reference: 'UNRELATED' } });
    await applyDataset(db, 'seed', target);
    await db.property.create({ data: { name: 'Unrelated record', reference: 'UNRELATED' } });
    await expect(applyDataset(db, 'reset', target)).rejects.toThrow(/inventory changed/);
    expect(await db.property.count()).toBe(6);
  } finally {
    await db.$disconnect();
  }
}, 60000);