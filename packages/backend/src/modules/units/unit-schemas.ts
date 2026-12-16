import { z } from 'zod';

export const UnitTypeEnum = z.enum([
  'SINGLE_ROOM',
  'BEDSITTER',
  'STUDIO',
  'ONE_BEDROOM',
  'TWO_BEDROOM',
  'THREE_BEDROOM',
  'FOUR_BEDROOM',
  'FIVE_PLUS_BEDROOM',
  'APARTMENT',
  'HOUSE',
  'VILLA',
  'OFFICE',
  'SHOP',
  'WAREHOUSE',
  'OTHER',
]);

export const UnitStatusEnum = z.enum(['AVAILABLE', 'OCCUPIED', 'PENDING_VACATION', 'PENDING_INSPECTION', 'RESERVED', 'UNDER_MAINTENANCE', 'INACTIVE', 'ARCHIVED']);

export const GPSLatitudeSchema = z.number().min(-90).max(90);
export const GPSLongitudeSchema = z.number().min(-180).max(180);
export const PowerMeterNumberSchema = z.string().trim().max(80).nullable().optional()
  .transform(value => value === '' ? null : value);

export const CreateUnitRequestSchema = z.object({
  reference: z.string().min(1).max(50),
  name: z.string().max(255).optional(),
  unitType: UnitTypeEnum,
  buildingId: z.string().cuid().or(z.string().uuid()).optional().nullable(),
  floor: z.coerce.number().int().nonnegative().optional(),
  roomNumber: z.string().max(50).optional(),
  powerMeterNumber: PowerMeterNumberSchema,
  bedrooms: z.coerce.number().int().nonnegative().optional(),
  bathrooms: z.coerce.number().int().nonnegative().optional(),
  selfContained: z.boolean().default(false),
  hasGarden: z.boolean().default(false),
  hasParking: z.boolean().default(false),
  hasOwnCompound: z.boolean().default(false),
  genderNeutral: z.boolean().default(true),
  studentsAllowed: z.boolean().default(false),
  description: z.string().optional(),
  monthlyRent: z.number().nonnegative(),
  depositAmount: z.number().nonnegative().optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
}).refine((data) => {
  if (data.buildingId === '') return true;
  return true;
});

export const UpdateUnitRequestSchema = z.object({
  name: z.string().max(255).optional(),
  unitType: UnitTypeEnum.optional(),
  buildingId: z.string().cuid().or(z.string().uuid()).optional().nullable(),
  floor: z.coerce.number().int().nonnegative().optional(),
  roomNumber: z.string().max(50).optional(),
  powerMeterNumber: PowerMeterNumberSchema,
  bedrooms: z.coerce.number().int().nonnegative().optional(),
  bathrooms: z.coerce.number().int().nonnegative().optional(),
  selfContained: z.boolean().optional(),
  hasGarden: z.boolean().optional(),
  hasParking: z.boolean().optional(),
  hasOwnCompound: z.boolean().optional(),
  genderNeutral: z.boolean().optional(),
  studentsAllowed: z.boolean().optional(),
  description: z.string().optional(),
  monthlyRent: z.number().nonnegative().optional(),
  depositAmount: z.number().nonnegative().optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
});

export const UpdateUnitStatusRequestSchema = z.object({
  status: UnitStatusEnum,
});

export const UnitListParamsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().optional(),
  buildingId: z.string().cuid().or(z.string().uuid()).optional(),
  unitType: UnitTypeEnum.optional(),
  status: UnitStatusEnum.optional(),
});

export const UnitResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  propertyId: z.string().cuid().or(z.string().uuid()),
  buildingId: z.string().cuid().or(z.string().uuid()).nullable(),
  reference: z.string(),
  name: z.string().nullable(),
  unitType: UnitTypeEnum,
  floor: z.number().int().nullable(),
  roomNumber: z.string().nullable(),
  powerMeterNumber: z.string().nullable(),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().int().nullable(),
  selfContained: z.boolean(),
  hasGarden: z.boolean(),
  hasParking: z.boolean(),
  hasOwnCompound: z.boolean(),
  genderNeutral: z.boolean(),
  studentsAllowed: z.boolean(),
  description: z.string().nullable(),
  monthlyRent: z.string(),
  depositAmount: z.string().nullable(),
  status: UnitStatusEnum,
  latitude: z.string().nullable(),
  longitude: z.string().nullable(),
  notes: z.string().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  building: z.object({
    id: z.string().cuid().or(z.string().uuid()),
    name: z.string(),
    reference: z.string().nullable(),
  }).optional(),
  property: z.object({
    id: z.string().cuid().or(z.string().uuid()),
    name: z.string(),
    reference: z.string(),
  }).optional(),
});

export const UnitListResponseSchema = z.object({
  units: z.array(UnitResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export interface PaginatedUnits {
  units: UnitResponse[];
  total: number;
  page: number;
  limit: number;
}

export type UnitType = z.infer<typeof UnitTypeEnum>;
export type UnitStatus = z.infer<typeof UnitStatusEnum>;
export type CreateUnitRequest = z.infer<typeof CreateUnitRequestSchema>;
export type UpdateUnitRequest = z.infer<typeof UpdateUnitRequestSchema>;
export type UpdateUnitStatusRequest = z.infer<typeof UpdateUnitStatusRequestSchema>;
export type UnitListParams = z.infer<typeof UnitListParamsSchema>;
export type UnitResponse = z.infer<typeof UnitResponseSchema>;
export type UnitListResponse = z.infer<typeof UnitListResponseSchema>;
