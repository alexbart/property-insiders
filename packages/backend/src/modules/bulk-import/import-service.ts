import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ConflictError, ValidationError } from '@middleware/error-handler';
import { CreateLandlordRequestSchema } from '../landlords/landlord-schemas';
import { landlordService } from '../landlords/landlord-service';
import { contract } from '../leases/lease-schemas';
import { saveDraftInTransaction, type Actor } from '../leases/lease-service';
import { CreatePropertyRequestSchema } from '../properties/property-schemas';
import { propertyService } from '../properties/property-service';
import { CreateTenantRequestSchema } from '../tenants/tenant-schemas';
import { tenantService } from '../tenants/tenant-service';
import { CreateUnitRequestSchema } from '../units/unit-schemas';
import { unitService } from '../units/unit-service';
import { sheets, type ImportRow, type Sheet } from './formats';

const key = z.string().trim().min(1).max(100);
const money = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/, 'Enter a KES amount with up to two decimal places');
const ownership = z.object({
  propertyKey: key, landlordKey: key,
  percentage: z.coerce.number().positive().max(100), startDate: z.string().date(),
});

function prepare(row: ImportRow) {
  const f = row.fields;
  const common = { location: row.location };
  switch (row.sheet) {
    case 'Properties': return { ...common, sheet: row.sheet, key: key.parse(f['key']), data: CreatePropertyRequestSchema.parse({
      name: f['name'], classification: f['classification'] || null, type: f['type'] || null,
    }) };
    case 'Landlords': return { ...common, sheet: row.sheet, key: key.parse(f['key']), data: CreateLandlordRequestSchema.parse({
      name: f['name'], type: f['type'], phone: f['phone'] || undefined, identification: f['identification'] || undefined, registrationNo: f['registrationNo'] || undefined,
    }) };
    case 'Ownership': return { ...common, sheet: row.sheet, data: ownership.parse(f) };
    case 'Units': return { ...common, sheet: row.sheet, key: key.parse(f['key']), propertyKey: key.parse(f['propertyKey']), data: CreateUnitRequestSchema.parse({
      reference: f['reference'], unitType: f['unitType'], monthlyRent: Number(money.parse(f['monthlyRent'])),
    }) };
    case 'Tenants': return { ...common, sheet: row.sheet, key: key.parse(f['key']), data: CreateTenantRequestSchema.parse({
      firstName: f['firstName'], middleName: f['middleName'] || undefined, lastName: f['lastName'],
      phoneNumber: f['phoneNumber'], email: f['email'] || undefined, identificationNumber: f['identificationNumber'] || undefined,
      identificationType: f['identificationType'] || undefined, identificationCountry: f['identificationCountry'] || undefined,
    }) };
    case 'Leases': return { ...common, sheet: row.sheet, unitKey: key.parse(f['unitKey']), tenantKey: key.parse(f['tenantKey']), data: contract.parse({
      leaseType: f['leaseType'], startDate: f['startDate'], endDate: f['endDate'] || null,
      monthlyRent: f['monthlyRent'], depositAmount: f['depositAmount'], rentDueDay: Number(f['rentDueDay']),
    }) };
  }
}

type Prepared = ReturnType<typeof prepare>;
type Issue = { location: string; message: string };
const normalized = (value: string) => value.trim().toLowerCase();
const phoneKey = (value: string) => {
  const digits = value.replace(/\D/g, '').replace(/^00/, '');
  if (/^0\d{9}$/.test(digits)) return '254' + digits.slice(1);
  return /^[17]\d{8}$/.test(digits) ? '254' + digits : digits;
};

function duplicateKeys(row: Prepared) {
  const keys: string[] = [];
  if ('key' in row) keys.push('row key|' + normalized(row.key));
  switch (row.sheet) {
    case 'Properties': keys.push('property name|' + normalized(row.data.name)); break;
    case 'Units': keys.push(`unit reference|${normalized(row.propertyKey)}|${normalized(row.data.reference)}`); break;
    case 'Leases': keys.push('lease unit|' + normalized(row.unitKey)); break;
    case 'Ownership': keys.push(`ownership|${normalized(row.data.propertyKey)}|${normalized(row.data.landlordKey)}`); break;
    case 'Tenants':
      keys.push('tenant phone|' + phoneKey(row.data.phoneNumber));
      if (row.data.email) keys.push('tenant email|' + normalized(row.data.email));
      if (row.data.identificationNumber) keys.push(`tenant ID|${row.data.identificationType}|${row.data.identificationCountry}|${normalized(row.data.identificationNumber)}`);
      break;
    case 'Landlords':
      if (row.data.identification) keys.push('landlord ID|' + normalized(row.data.identification));
      if (row.data.registrationNo) keys.push('landlord registration|' + normalized(row.data.registrationNo));
      break;
  }
  return keys;
}

function inspect(rows: ImportRow[]) {
  const prepared: Prepared[] = [];
  const issues: Issue[] = [];
  const counts: Record<string, number> = Object.fromEntries(sheets.map((sheet) => [sheet, 0]));
  for (const row of rows) {
    counts[row.sheet] = (counts[row.sheet] ?? 0) + 1;
    try {
      prepared.push(prepare(row));
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      for (const issue of error.issues) issues.push({ location: row.location, message: `${issue.path.join('.') || 'row'}: ${issue.message}` });
    }
  }
  const seen = new Map<string, string>();
  const references = new Map<string, Sheet>();
  const totals = new Map<string, Prisma.Decimal>();
  function checkRef(row: Prepared, value: string, sheet: Sheet) {
    if (references.get(normalized(value)) !== sheet) {
      issues.push({ location: row.location, message: `Enter a key from the ${sheet} sheet` });
    }
  }
  for (const row of prepared) {
    if ('key' in row) references.set(normalized(row.key), row.sheet);
    for (const token of duplicateKeys(row)) {
      const previous = seen.get(token);
      if (previous) issues.push({ location: row.location, message: `Duplicate ${token.split('|')[0]} also found at ${previous}` });
      else seen.set(token, row.location);
    }
  }
  for (const row of prepared) {
    if (row.sheet === 'Units') checkRef(row, row.propertyKey, 'Properties');
    if (row.sheet === 'Leases') {
      checkRef(row, row.unitKey, 'Units');
      checkRef(row, row.tenantKey, 'Tenants');
    }
    if (row.sheet === 'Ownership') {
      checkRef(row, row.data.propertyKey, 'Properties');
      checkRef(row, row.data.landlordKey, 'Landlords');
      const propertyKey = normalized(row.data.propertyKey);
      const value = (totals.get(propertyKey) ?? new Prisma.Decimal(0)).plus(row.data.percentage);
      totals.set(propertyKey, value);
      if (value.gt(100)) issues.push({ location: row.location, message: 'Property ownership shares exceed 100%' });
    }
  }
  return { prepared, issues, counts };
}

async function existingProperties(client: Prisma.TransactionClient, rows: Prepared[]) {
  const properties = rows.filter((row) => row.sheet === 'Properties');
  if (!properties.length) return [];
  const matches = await client.property.findMany({
    where: { name: { in: properties.map(({ data }) => data.name), mode: 'insensitive' } },
    select: { name: true },
  });
  const names = new Set(matches.map(({ name }) => normalized(name)));
  return properties.filter(({ data }) => names.has(normalized(data.name)))
    .map(({ location }) => ({ location, message: 'A property with this name already exists' }));
}

export async function previewImport(rows: ImportRow[]) {
  const { prepared, issues, counts } = inspect(rows);
  return { counts, issues: [...issues, ...await existingProperties(prisma, prepared)] };
}

async function commitRow<T>(row: Prepared, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof AppError) throw new AppError(error.code, `${row.location}: ${error.message}`, error.statusCode);
    throw error;
  }
}

export async function applyImport(rows: ImportRow[], actor: Actor) {
  const { prepared, issues, counts } = inspect(rows);
  if (issues.length) throw new ValidationError('Resolve the import preview errors first', issues);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(228615)`;
    const duplicates = await existingProperties(tx, prepared);
    if (duplicates.length) throw new ConflictError(`${duplicates[0]!.location}: ${duplicates[0]!.message}`);
    const ids = new Map<string, string>();
    function id(value: string) {
      const result = ids.get(normalized(value));
      if (!result) throw new ValidationError('Related import row is unavailable');
      return result;
    }
    const owners = prepared.filter((row) => row.sheet === 'Ownership');
    for (const sheet of ['Landlords', 'Properties', 'Units', 'Tenants', 'Leases'] as const) {
      for (const row of prepared.filter((row) => row.sheet === sheet)) {
        await commitRow(row, async () => {
          switch (row.sheet) {
            case 'Landlords': ids.set(normalized(row.key), (await landlordService.createLandlordInTransaction(tx, row.data, actor.requestId, actor.id)).id); break;
            case 'Properties': {
              const data = {
                ...row.data,
                ownershipShares: owners.filter((owner) => normalized(owner.data.propertyKey) === normalized(row.key))
                  .map(({ data: share }) => ({
                    landlordId: id(share.landlordKey), percentage: share.percentage, startDate: `${share.startDate}T00:00:00.000Z`,
                  })),
              };
              ids.set(normalized(row.key), (await propertyService.createPropertyInTransaction(tx, data, actor.requestId, actor.id)).id);
              break;
            }
            case 'Units': ids.set(normalized(row.key), (await unitService.createUnitInTransaction(tx, id(row.propertyKey), row.data, actor.requestId, actor.id)).id); break;
            case 'Tenants': ids.set(normalized(row.key), (await tenantService.createTenantInTransaction(tx, row.data, actor.requestId, actor.id)).id); break;
            case 'Leases': await saveDraftInTransaction(tx, { ...row.data, unitId: id(row.unitKey), tenantId: id(row.tenantKey) }, actor); break;
          }
        });
      }
    }
    return { counts };
  }, { timeout: 25000 });
}
