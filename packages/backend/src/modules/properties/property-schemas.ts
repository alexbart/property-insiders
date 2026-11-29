import { z } from 'zod';

export const PropertyClassificationEnum = z.enum(['RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'LAND', 'INDUSTRIAL']);
export const PropertyTypeEnum = z.enum(['APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM', 'OFFICE', 'RETAIL', 'WAREHOUSE', 'LAND_PARCEL', 'OTHER']);
export const PropertyStatusEnum = z.enum(['ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'PENDING_VERIFICATION', 'ARCHIVED']);

export const GPSLatitudeSchema = z.number().min(-90).max(90);
export const GPSLongitudeSchema = z.number().min(-180).max(180);

export const CreatePropertyRequestSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  classification: PropertyClassificationEnum.default('RESIDENTIAL'),
  type: PropertyTypeEnum.default('APARTMENT'),
  addressLine1: z.string().max(255).optional(),
  addressLine2: z.string().max(255).optional(),
  city: z.string().max(100).optional(),
  county: z.string().max(100).optional(),
  subCounty: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
  postalAddressLine1: z.string().max(255).optional(),
  postalAddressLine2: z.string().max(255).optional(),
  postalCity: z.string().max(100).optional(),
  postalCounty: z.string().max(100).optional(),
  postalPostalCode: z.string().max(20).optional(),
  postalCountry: z.string().max(100).optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
  ownershipShares: z.array(z.object({
    landlordId: z.string().cuid().or(z.string().uuid()),
    percentage: z.number().positive().max(100),
    startDate: z.string().datetime(),
    endDate: z.string().datetime().optional(),
    notes: z.string().optional(),
  })).optional(),
}).refine((data) => {
  const validCombinations: Record<string, string[]> = {
    RESIDENTIAL: ['APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM'],
    COMMERCIAL: ['OFFICE', 'RETAIL', 'WAREHOUSE'],
    MIXED_USE: ['APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM', 'OFFICE', 'RETAIL'],
    LAND: ['LAND_PARCEL'],
    INDUSTRIAL: ['WAREHOUSE', 'OTHER'],
  };
  const allowedTypes = validCombinations[data.classification] ?? [];
  return allowedTypes.includes(data.type);
}, {
  message: 'Invalid property type for the selected classification',
  path: ['type'],
}).refine((data) => {
  if (data.ownershipShares && data.ownershipShares.length > 0) {
    const totalPercentage = data.ownershipShares.reduce((sum, share) => sum + share.percentage, 0);
    return totalPercentage <= 100;
  }
  return true;
}, {
  message: 'Total ownership percentage cannot exceed 100%',
  path: ['ownershipShares'],
});

export const UpdatePropertyRequestSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().optional(),
  classification: PropertyClassificationEnum.optional(),
  type: PropertyTypeEnum.optional(),
  addressLine1: z.string().max(255).optional(),
  addressLine2: z.string().max(255).optional(),
  city: z.string().max(100).optional(),
  county: z.string().max(100).optional(),
  subCounty: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
  postalAddressLine1: z.string().max(255).optional(),
  postalAddressLine2: z.string().max(255).optional(),
  postalCity: z.string().max(100).optional(),
  postalCounty: z.string().max(100).optional(),
  postalPostalCode: z.string().max(20).optional(),
  postalCountry: z.string().max(100).optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
}).refine((data) => {
  if (data.classification && data.type) {
    const validCombinations: Record<string, string[]> = {
      RESIDENTIAL: ['APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM'],
      COMMERCIAL: ['OFFICE', 'RETAIL', 'WAREHOUSE'],
      MIXED_USE: ['APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM', 'OFFICE', 'RETAIL'],
      LAND: ['LAND_PARCEL'],
      INDUSTRIAL: ['WAREHOUSE', 'OTHER'],
    };
    const allowedTypes = validCombinations[data.classification] ?? [];
    return allowedTypes.includes(data.type);
  }
  return true;
}, {
  message: 'Invalid property type for the selected classification',
  path: ['type'],
});

export const UpdatePropertyStatusRequestSchema = z.object({
  status: PropertyStatusEnum,
});

export const PropertyListParamsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().optional(),
  classification: PropertyClassificationEnum.optional(),
  type: PropertyTypeEnum.optional(),
  status: PropertyStatusEnum.optional(),
  county: z.string().optional(),
  subCounty: z.string().optional(),
  city: z.string().optional(),
});

export const CreateOwnershipShareRequestSchema = z.object({
  landlordId: z.string().cuid().or(z.string().uuid()),
  percentage: z.number().positive().max(100),
  startDate: z.string().datetime(),
  endDate: z.string().datetime().optional(),
  notes: z.string().optional(),
});

export const UpdateOwnershipShareRequestSchema = z.object({
  percentage: z.number().positive().max(100).optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional().nullable(),
  notes: z.string().optional(),
});

export const EndOwnershipShareRequestSchema = z.object({
  endDate: z.string().datetime(),
});

export const OwnershipShareListParamsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  landlordId: z.string().cuid().or(z.string().uuid()).optional(),
  activeOnly: z.coerce.boolean().default(false),
});

export const PropertyMediaResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  propertyId: z.string().cuid().or(z.string().uuid()),
  storageKey: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  isPrimary: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string().datetime(),
});

export const PropertyResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  reference: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  classification: PropertyClassificationEnum,
  type: PropertyTypeEnum,
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  county: z.string().nullable(),
  subCounty: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  postalAddressLine1: z.string().nullable(),
  postalAddressLine2: z.string().nullable(),
  postalCity: z.string().nullable(),
  postalCounty: z.string().nullable(),
  postalPostalCode: z.string().nullable(),
  postalCountry: z.string().nullable(),
  latitude: z.string().nullable(),
  longitude: z.string().nullable(),
  status: PropertyStatusEnum,
  notes: z.string().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  media: z.array(PropertyMediaResponseSchema).optional(),
  ownershipShares: z.array(z.object({
    id: z.string().cuid().or(z.string().uuid()),
    propertyId: z.string().cuid().or(z.string().uuid()),
    landlordId: z.string().cuid().or(z.string().uuid()),
    percentage: z.string(),
    startDate: z.string().datetime(),
    endDate: z.string().datetime().nullable(),
    notes: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string().datetime(),
    landlord: z.object({
      id: z.string().cuid().or(z.string().uuid()),
      name: z.string(),
      type: z.enum(['INDIVIDUAL', 'CORPORATE']),
    }).optional(),
  })).optional(),
});

export const PropertyListResponseSchema = z.object({
  properties: z.array(PropertyResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export const OwnershipShareResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  propertyId: z.string().cuid().or(z.string().uuid()),
  landlordId: z.string().cuid().or(z.string().uuid()),
  percentage: z.string(),
  startDate: z.string().datetime(),
  endDate: z.string().datetime().nullable(),
  notes: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string().datetime(),
  landlord: z.object({
    id: z.string().cuid().or(z.string().uuid()),
    name: z.string(),
    type: z.enum(['INDIVIDUAL', 'CORPORATE']),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }).optional(),
});

export const OwnershipShareListResponseSchema = z.object({
  ownershipShares: z.array(OwnershipShareResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export interface PaginatedProperties {
  properties: PropertyResponse[];
  total: number;
  page: number;
  limit: number;
}

export interface PaginatedOwnershipShares {
  ownershipShares: OwnershipShareResponse[];
  total: number;
  page: number;
  limit: number;
}

export type PropertyClassification = z.infer<typeof PropertyClassificationEnum>;
export type PropertyType = z.infer<typeof PropertyTypeEnum>;
export type PropertyStatus = z.infer<typeof PropertyStatusEnum>;
export type CreatePropertyRequest = z.infer<typeof CreatePropertyRequestSchema>;
export type UpdatePropertyRequest = z.infer<typeof UpdatePropertyRequestSchema>;
export type UpdatePropertyStatusRequest = z.infer<typeof UpdatePropertyStatusRequestSchema>;
export type PropertyListParams = z.infer<typeof PropertyListParamsSchema>;
export type CreateOwnershipShareRequest = z.infer<typeof CreateOwnershipShareRequestSchema>;
export type UpdateOwnershipShareRequest = z.infer<typeof UpdateOwnershipShareRequestSchema>;
export type EndOwnershipShareRequest = z.infer<typeof EndOwnershipShareRequestSchema>;
export type OwnershipShareListParams = z.infer<typeof OwnershipShareListParamsSchema>;
export type PropertyResponse = z.infer<typeof PropertyResponseSchema>;
export type PropertyListResponse = z.infer<typeof PropertyListResponseSchema>;
export type OwnershipShareResponse = z.infer<typeof OwnershipShareResponseSchema>;
export type OwnershipShareListResponse = z.infer<typeof OwnershipShareListResponseSchema>;
