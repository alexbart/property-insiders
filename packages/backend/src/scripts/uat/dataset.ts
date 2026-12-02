import { createHash } from 'node:crypto';
import type { PrismaClient, Prisma } from '@prisma/client';
import { nairobiDate } from '../../lib/yearly-reference';
import { approvedServerAddresses, clearDataset, DATABASE, DATASET, fingerprint, lockTarget } from './guard';

type Marker = { dataset: string; digest: string; anchor: string };
const locations = [
  ['River Court', 'Nairobi', 'Nairobi', 'Kilimani'],
  ['Acacia Gardens', 'Ruiru', 'Kiambu', 'Membley'],
  ['Coast View', 'Mombasa', 'Mombasa', 'Nyali'],
  ['Lake Corner', 'Kisumu', 'Kisumu', 'Milimani'],
  ['Rift Ridge', 'Nakuru', 'Nakuru', 'Section 58'],
] as const;
const given = ['Amina', 'Brian', 'Faith', 'Kevin', 'Mercy', 'Njeri', 'Otieno', 'Zawadi'];
const family = ['Barasa', 'Kamau', 'Muli', 'Odhiambo', 'Wanjiku'];
const code = (kind: string, n: number) => 'UAT-' + kind + '-' + String(n + 1).padStart(3, '0');
const id = (kind: string, n: number) => 'c' + createHash('sha256').update(code(kind, n)).digest('hex').slice(0, 24);
const day = (anchor: Date, offset: number) => new Date(anchor.getTime() + offset * 86_400_000);

async function populate(tx: Prisma.TransactionClient, anchor: Date): Promise<void> {
  await tx.landlord.createMany({ data: ['Acacia Holdings', 'Achieng Estates', 'Jabali Homes', 'Mwanga Properties'].map((name, i) => ({
    id: id('L', i), name, type: 'CORPORATE', registrationNo: code('REG', i),
  })) });
  await tx.tenant.createMany({ data: Array.from({ length: 40 }, (_, i) => ({
    id: id('T', i), reference: code('T', i), firstName: given[i % given.length]!,
    lastName: family[Math.floor(i / given.length)]!, phoneNumber: '+25400000' + String(i).padStart(4, '0'),
    email: 'tenant-' + (i + 1) + '@example.invalid',
  })) });
  await tx.vendor.createMany({ data: ['Roofing', 'Plumbing', 'Electrical', 'Security', 'Cleaning', 'Building Repairs'].map((trade, i) => ({
    id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'), reference: code('V', i), displayName: 'UAT ' + trade, type: 'ORGANISATION',
  })) });

  for (const [i, [name, city, county, addressLine1]] of locations.entries()) {
    const propertyId = id('P', i);
    const buildingId = id('B', i);
    await tx.property.create({ data: { id: propertyId, reference: code('P', i), name, city, county, addressLine1, status: 'ACTIVE' } });
    await tx.building.create({ data: { id: buildingId, propertyId, reference: code('B', i), name: 'Block A', floors: 4 } });
    if (i === 0) {
      await tx.ownershipShare.create({ data: {
        id: id('OLD-OWN', i), propertyId, landlordId: id('L', 3), percentage: 100,
        startDate: day(anchor, -730), endDate: day(anchor, -181),
      } });
    }
    await tx.ownershipShare.create({ data: {
      id: id('OWN', i), propertyId, landlordId: id('L', i % 4), percentage: 100,
      startDate: day(anchor, i === 0 ? -180 : -730),
    } });
    for (let room = 0; room < 12; room++) {
      const unitId = id('U', i * 12 + room);
      const rent = 14000 + i * 2700 + room * 750;
      await tx.unit.create({ data: {
        id: unitId, propertyId, buildingId, reference: code('U', i * 12 + room), floor: Math.floor(room / 3),
        unitType: room % 3 === 0 ? 'TWO_BEDROOM' : 'ONE_BEDROOM', monthlyRent: rent, depositAmount: rent,
        status: room < 8 ? 'OCCUPIED' : 'AVAILABLE',
      } });
      if (room >= 8) continue;
      const tenantId = id('T', i * 8 + room);
      const oldId = id('EXPIRED', i);
      if (room === 0) {
        await tx.lease.create({ data: {
          id: oldId, reference: code('EXPIRED', i), tenantId, unitId, leaseType: 'FIXED_TERM', status: 'EXPIRED',
          startDate: day(anchor, -570), endDate: day(anchor, -211), activatedAt: day(anchor, -570),
          monthlyRent: rent - 1000, depositAmount: rent - 1000, rentDueDay: 5,
        } });
      }
      const leaseId = id('LEASE', i * 8 + room);
      await tx.lease.create({ data: {
        id: leaseId, reference: code('LEASE', i * 8 + room), tenantId, unitId, leaseType: 'PERIODIC', status: 'ACTIVE',
        startDate: day(anchor, -210), activatedAt: day(anchor, -210), signedDate: day(anchor, -211),
        moveInDate: day(anchor, -210), monthlyRent: rent, depositAmount: rent, rentDueDay: 5,
        ...(room === 0 ? { previousLeaseId: oldId } : {}),
      } });
    }
  }
  await tx.auditLog.create({ data: {
    requestId: DATASET, action: 'UAT_DATASET_SEEDED', entity: 'UatDataset', entityId: DATASET,
    newValues: { anchor: nairobiDate(anchor), properties: 5, units: 60, tenants: 40, landlords: 4, leases: 45, contractors: 6 },
  } });
}

export async function applyDataset(client: PrismaClient, action: 'seed' | 'reset', database = DATABASE, bridgeAddress?: string): Promise<string> {
  return client.$transaction(async (tx) => {
    const tables = await lockTarget(tx, database, approvedServerAddresses(bridgeAddress));
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS public.uat_dataset (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        dataset text NOT NULL, digest text NOT NULL, anchor text NOT NULL
      )
    `;
    const [marker] = await tx.$queryRaw<Marker[]>`SELECT dataset, digest, anchor FROM public.uat_dataset`;
    const before = await fingerprint(tx, tables);
    if (marker) {
      if (marker.dataset !== DATASET || marker.digest !== before.hash) {
        throw new Error('Dataset inventory changed. Inspect the dedicated database before attempting a reset');
      }
      if (action === 'seed') return 'Dataset already installed at ' + marker.anchor;
      await clearDataset(tx, tables);
      await tx.$executeRaw`DROP TABLE public.uat_dataset`;
      return 'Removed the verified dataset';
    }
    if (action === 'reset' || before.count > 0) throw new Error('No matching dataset marker or database contains existing application records');
    const anchor = nairobiDate();
    await populate(tx, new Date(anchor));
    const after = await fingerprint(tx, tables);
    await tx.$executeRaw`INSERT INTO public.uat_dataset (dataset, digest, anchor) VALUES (${DATASET}, ${after.hash}, ${anchor})`;
    return 'Installed ' + DATASET + ' at ' + anchor;
  }, { timeout: 120000 });
}