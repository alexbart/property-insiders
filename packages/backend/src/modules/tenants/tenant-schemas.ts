import { z } from 'zod';

export const TenantStatusEnum = z.enum([
  'ACTIVE',
  'INACTIVE',
  'BLACKLISTED',
  'ARCHIVED',
]);
export const IdentificationTypeEnum = z.enum([
  'NATIONAL_ID',
  'PASSPORT',
  'ALIEN_ID',
  'OTHER',
]);
export const TenantDocumentTypeEnum = z.enum([
  'NATIONAL_ID',
  'PASSPORT',
  'EMPLOYMENT_DOCUMENT',
  'GUARANTOR_DOCUMENT',
  'OTHER',
]);

const phone = z
  .string()
  .trim()
  .min(8)
  .max(24)
  .regex(/^\+?[\d ().-]+$/);
const birthDate = z
  .string()
  .datetime()
  .refine(
    (value) =>
      new Date(value) >= new Date('1900-01-01') &&
      new Date(value) <= new Date(),
    'Date of birth must be between 1900 and today'
  );

export const CreateTenantRequestSchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required').max(100),
    middleName: z.string().max(100).optional().nullable(),
    lastName: z.string().trim().min(1, 'Last name is required').max(100),
    email: z.string().email('Invalid email format').optional().nullable(),
    phoneNumber: phone,
    alternativePhone: phone.optional().nullable(),
    identificationType: IdentificationTypeEnum.optional().nullable(),
    identificationNumber: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .optional()
      .nullable(),
    identificationCountry: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/)
      .optional()
      .nullable(),
    dateOfBirth: birthDate.optional().nullable(),
    occupation: z.string().max(100).optional().nullable(),
    employer: z.string().max(100).optional().nullable(),
    postalAddress: z.string().max(255).optional().nullable(),
    physicalAddress: z.string().max(255).optional().nullable(),
    emergencyContactName: z.string().max(100).optional().nullable(),
    emergencyContactPhone: phone.optional().nullable(),
    emergencyContactRelationship: z.string().max(50).optional().nullable(),
    nextOfKinName: z.string().max(100).optional().nullable(),
    nextOfKinPhone: phone.optional().nullable(),
    nextOfKinRelationship: z.string().max(50).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  })
  .refine(
    (data) =>
      Boolean(data.identificationType) === Boolean(data.identificationNumber) &&
      Boolean(data.identificationCountry) ===
        Boolean(data.identificationNumber),
    {
      message:
        'Identification type, issuing country and number must be provided together',
      path: ['identificationNumber'],
    }
  );

export const UpdateTenantRequestSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  middleName: z.string().max(100).optional().nullable(),
  lastName: z.string().trim().min(1).max(100).optional(),
  email: z.string().email().optional().nullable(),
  phoneNumber: phone.optional(),
  alternativePhone: phone.optional().nullable(),
  identificationType: IdentificationTypeEnum.optional().nullable(),
  identificationNumber: z.string().trim().min(1).max(50).optional().nullable(),
  identificationCountry: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .optional()
    .nullable(),
  dateOfBirth: birthDate.optional().nullable(),
  occupation: z.string().max(100).optional().nullable(),
  employer: z.string().max(100).optional().nullable(),
  postalAddress: z.string().max(255).optional().nullable(),
  physicalAddress: z.string().max(255).optional().nullable(),
  emergencyContactName: z.string().max(100).optional().nullable(),
  emergencyContactPhone: phone.optional().nullable(),
  emergencyContactRelationship: z.string().max(50).optional().nullable(),
  nextOfKinName: z.string().max(100).optional().nullable(),
  nextOfKinPhone: phone.optional().nullable(),
  nextOfKinRelationship: z.string().max(50).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
});

export const UpdateTenantStatusRequestSchema = z.object({
  status: TenantStatusEnum,
});

export const TenantListParamsSchema = z.object({
  page: z.coerce.number().int().positive().max(100000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['newest', 'name']).optional(),
  status: TenantStatusEnum.optional(),
  identificationType: IdentificationTypeEnum.optional(),
});

export const TenantResponseSchema = z.object({
  id: z.string(),
  reference: z.string(),
  firstName: z.string(),
  middleName: z.string().nullable(),
  lastName: z.string(),
  email: z.string().nullable(),
  phoneNumber: z.string(),
  alternativePhone: z.string().nullable(),
  identificationType: z.string().nullable(),
  identificationNumber: z.string().nullable(),
  identificationCountry: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  occupation: z.string().nullable(),
  employer: z.string().nullable(),
  postalAddress: z.string().nullable(),
  physicalAddress: z.string().nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactPhone: z.string().nullable(),
  emergencyContactRelationship: z.string().nullable(),
  nextOfKinName: z.string().nullable(),
  nextOfKinPhone: z.string().nullable(),
  nextOfKinRelationship: z.string().nullable(),
  notes: z.string().nullable(),
  status: TenantStatusEnum,
  userId: z.string().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  user: z
    .object({
      id: z.string(),
      email: z.string(),
      fullName: z.string().nullable(),
    })
    .optional(),
  documents: z
    .array(
      z.object({
        id: z.string(),
        tenantId: z.string(),
        documentType: z.string(),
        fileName: z.string(),
        contentType: z.string(),
        sizeBytes: z.number(),
        uploadedBy: z.string().nullable(),
        createdAt: z.string(),
      })
    )
    .optional(),
});

export const TenantListResponseSchema = z.object({
  tenants: z.array(
    TenantResponseSchema.pick({
      id: true,
      reference: true,
      firstName: true,
      middleName: true,
      lastName: true,
      email: true,
      phoneNumber: true,
      status: true,
      createdAt: true,
    })
  ),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export const CreateTenantDocumentRequestSchema = z.object({
  documentType: TenantDocumentTypeEnum,
  fileName: z.string().trim().min(1).max(255),
  storageKey: z.string().trim().min(1).max(500),
  contentType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().positive().max(2147483647),
});

export const TenantDocumentResponseSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  documentType: TenantDocumentTypeEnum,
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  uploadedBy: z.string().nullable(),
  createdAt: z.string(),
});

export const LinkAccountRequestSchema = z.object({
  userId: z.string().cuid(),
});

export type TenantStatus = z.infer<typeof TenantStatusEnum>;
export type IdentificationType = z.infer<typeof IdentificationTypeEnum>;
export type TenantDocumentType = z.infer<typeof TenantDocumentTypeEnum>;
export type CreateTenantRequest = z.infer<typeof CreateTenantRequestSchema>;
export type UpdateTenantRequest = z.infer<typeof UpdateTenantRequestSchema>;
export type UpdateTenantStatusRequest = z.infer<
  typeof UpdateTenantStatusRequestSchema
>;
export type TenantListParams = z.infer<typeof TenantListParamsSchema>;
export type TenantResponse = z.infer<typeof TenantResponseSchema>;
export type TenantListResponse = z.infer<typeof TenantListResponseSchema>;
export type CreateTenantDocumentRequest = z.infer<
  typeof CreateTenantDocumentRequestSchema
>;
export type TenantDocumentResponse = z.infer<
  typeof TenantDocumentResponseSchema
>;
export type LinkAccountRequest = z.infer<typeof LinkAccountRequestSchema>;

export const TENANT_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'BLACKLISTED', label: 'Blacklisted' },
  { value: 'ARCHIVED', label: 'Archived' },
] as const;

export const IDENTIFICATION_TYPE_OPTIONS = [
  { value: 'NATIONAL_ID', label: 'National ID' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'ALIEN_ID', label: 'Alien ID' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const TENANT_DOCUMENT_TYPE_OPTIONS = [
  { value: 'NATIONAL_ID', label: 'National ID' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'EMPLOYMENT_DOCUMENT', label: 'Employment Document' },
  { value: 'GUARANTOR_DOCUMENT', label: 'Guarantor Document' },
  { value: 'OTHER', label: 'Other' },
] as const;

export interface PaginatedTenants {
  tenants: TenantListResponse['tenants'];
  total: number;
  page: number;
  limit: number;
}
