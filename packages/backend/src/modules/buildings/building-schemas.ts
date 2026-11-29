import { z } from 'zod';

export const BuildingStatusEnum = z.enum(['ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'ARCHIVED']);

export const GPSLatitudeSchema = z.number().min(-90).max(90);
export const GPSLongitudeSchema = z.number().min(-180).max(180);

export const CreateBuildingRequestSchema = z.object({
  name: z.string().min(1).max(255),
  reference: z.string().max(50).optional(),
  description: z.string().optional(),
  floors: z.coerce.number().int().nonnegative().optional(),
  address: z.string().max(500).optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
});

export const UpdateBuildingRequestSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  reference: z.string().max(50).optional().nullable(),
  description: z.string().optional(),
  floors: z.coerce.number().int().nonnegative().optional(),
  address: z.string().max(500).optional(),
  latitude: GPSLatitudeSchema.optional(),
  longitude: GPSLongitudeSchema.optional(),
  notes: z.string().optional(),
});

export const UpdateBuildingStatusRequestSchema = z.object({
  status: BuildingStatusEnum,
});

export const BuildingListParamsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().optional(),
  status: BuildingStatusEnum.optional(),
});

export const BuildingResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  propertyId: z.string().cuid().or(z.string().uuid()),
  name: z.string(),
  reference: z.string().nullable(),
  description: z.string().nullable(),
  floors: z.number().int().nullable(),
  address: z.string().nullable(),
  latitude: z.string().nullable(),
  longitude: z.string().nullable(),
  status: BuildingStatusEnum,
  notes: z.string().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  property: z.object({
    id: z.string().cuid().or(z.string().uuid()),
    name: z.string(),
    reference: z.string(),
  }).optional(),
  unitCount: z.number().int().optional(),
  activeUnitCount: z.number().int().optional(),
});

export const BuildingListResponseSchema = z.object({
  buildings: z.array(BuildingResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export interface PaginatedBuildings {
  buildings: BuildingResponse[];
  total: number;
  page: number;
  limit: number;
}

export type BuildingStatus = z.infer<typeof BuildingStatusEnum>;
export type CreateBuildingRequest = z.infer<typeof CreateBuildingRequestSchema>;
export type UpdateBuildingRequest = z.infer<typeof UpdateBuildingRequestSchema>;
export type UpdateBuildingStatusRequest = z.infer<typeof UpdateBuildingStatusRequestSchema>;
export type BuildingListParams = z.infer<typeof BuildingListParamsSchema>;
export type BuildingResponse = z.infer<typeof BuildingResponseSchema>;
export type BuildingListResponse = z.infer<typeof BuildingListResponseSchema>;
