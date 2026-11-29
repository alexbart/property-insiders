import { z } from 'zod';
import { id, leaseStatus, leaseType } from '@modules/leases/lease-schemas';
import { UnitStatusEnum, UnitTypeEnum } from '@modules/units/unit-schemas';

export const reports = z.enum([
  'properties',
  'landlords',
  'units',
  'occupancy',
  'vacancies',
  'tenants',
  'lease-expiries',
  'rental-projections',
  'ownership-projections',
  'data-quality',
]);
export type Report = z.infer<typeof reports>;
export const query = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(['asc', 'desc']).default('asc'),
    search: z.string().trim().max(100).optional(),
    landlordId: id.optional(),
    propertyId: id.optional(),
    buildingId: id.optional(),
    classification: z.string().max(50).optional(),
    county: z.string().trim().max(100).optional(),
    subCounty: z.string().trim().max(100).optional(),
    propertyStatus: z.string().max(50).optional(),
    unitType: UnitTypeEnum.optional(),
    unitStatus: UnitStatusEnum.optional(),
    leaseStatus: leaseStatus.optional(),
    leaseType: leaseType.optional(),
    window: z.enum(['7', '30', '60', '90']).default('30'),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'The date range is reversed',
  });
export type Query = z.infer<typeof query>;
