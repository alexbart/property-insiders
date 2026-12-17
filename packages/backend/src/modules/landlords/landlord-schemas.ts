import { z } from 'zod';

export const LandlordTypeEnum = z.enum(['INDIVIDUAL', 'CORPORATE']);
export const LandlordStatusEnum = z.enum(['ACTIVE', 'INACTIVE']);

const LandlordFieldsSchema = z.object({
  type: LandlordTypeEnum,
  name: z.string().min(1).max(255),
  email: z.string().email().optional(),
  phone: z.string().max(50).optional(),
  identification: z.string().max(100).optional(),
  registrationNo: z.string().max(100).optional(),
  addressLine1: z.string().max(255).optional(),
  addressLine2: z.string().max(255).optional(),
  city: z.string().max(100).optional(),
  county: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
  notes: z.string().optional(),
  userId: z.string().cuid().or(z.string().uuid()).optional(),
});

export const BulkImportLandlordSchema = LandlordFieldsSchema.refine(
  (data) => data.type !== 'CORPORATE' || Boolean(data.registrationNo?.trim()),
  { message: 'Corporate landlords require a registration number', path: ['registrationNo'] },
);

export const CreateLandlordRequestSchema = LandlordFieldsSchema.refine((data) => {
  if (data.type === 'CORPORATE' && !data.registrationNo) {
    return false;
  }
  if (data.type === 'INDIVIDUAL' && !data.identification) {
    return false;
  }
  return true;
}, {
  message: 'Corporate landlords require registration number; individual landlords require identification',
  path: ['type'],
});

export const UpdateLandlordRequestSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  email: z.string().email().optional(),
  phone: z.string().max(50).optional(),
  identification: z.string().max(100).optional(),
  registrationNo: z.string().max(100).optional(),
  addressLine1: z.string().max(255).optional(),
  addressLine2: z.string().max(255).optional(),
  city: z.string().max(100).optional(),
  county: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
  notes: z.string().optional(),
  userId: z.string().cuid().or(z.string().uuid()).optional(),
});

export const UpdateLandlordStatusRequestSchema = z.object({
  status: LandlordStatusEnum,
});

export const LandlordListParamsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().optional(),
  type: LandlordTypeEnum.optional(),
  status: LandlordStatusEnum.optional(),
});

export const LandlordResponseSchema = z.object({
  id: z.string().cuid().or(z.string().uuid()),
  type: LandlordTypeEnum,
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  identification: z.string().nullable(),
  registrationNo: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  county: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  notes: z.string().nullable(),
  status: LandlordStatusEnum,
  userId: z.string().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const LandlordListResponseSchema = z.object({
  landlords: z.array(LandlordResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export type LandlordType = z.infer<typeof LandlordTypeEnum>;
export type LandlordStatus = z.infer<typeof LandlordStatusEnum>;
export type CreateLandlordRequest = z.infer<typeof CreateLandlordRequestSchema>;
export type UpdateLandlordRequest = z.infer<typeof UpdateLandlordRequestSchema>;
export type UpdateLandlordStatusRequest = z.infer<typeof UpdateLandlordStatusRequestSchema>;
export type LandlordListParams = z.infer<typeof LandlordListParamsSchema>;
export type LandlordResponse = z.infer<typeof LandlordResponseSchema>;
export type LandlordListResponse = z.infer<typeof LandlordListResponseSchema>;
