export type TenantStatus = 'ACTIVE' | 'INACTIVE' | 'BLACKLISTED' | 'ARCHIVED';

export type IdentificationType =
  'NATIONAL_ID' | 'PASSPORT' | 'ALIEN_ID' | 'OTHER';

export type TenantDocumentType =
  | 'NATIONAL_ID'
  | 'PASSPORT'
  | 'EMPLOYMENT_DOCUMENT'
  | 'GUARANTOR_DOCUMENT'
  | 'OTHER';

export interface Tenant {
  id: string;
  reference: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  email: string | null;
  phoneNumber: string;
  alternativePhone: string | null;
  identificationType: string | null;
  identificationNumber: string | null;
  identificationCountry: string | null;
  dateOfBirth: string | null;
  occupation: string | null;
  employer: string | null;
  postalAddress: string | null;
  physicalAddress: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship: string | null;
  nextOfKinName: string | null;
  nextOfKinPhone: string | null;
  nextOfKinRelationship: string | null;
  notes: string | null;
  status: TenantStatus;
  userId: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  user?:
    | {
        id: string;
        email: string;
        fullName: string | null;
      }
    | undefined;
  documents?: TenantDocument[];
}

export interface TenantDocument {
  id: string;
  tenantId: string;
  documentType: TenantDocumentType;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

export interface TenantListParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: TenantStatus;
  identificationType?: IdentificationType;
  sort?: 'newest' | 'name';
}

export type TenantSummary = Pick<
  Tenant,
  | 'id'
  | 'reference'
  | 'firstName'
  | 'middleName'
  | 'lastName'
  | 'email'
  | 'phoneNumber'
  | 'status'
  | 'createdAt'
>;

export interface TenantListResponse {
  tenants: TenantSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface CreateTenantRequest {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  email?: string | null;
  phoneNumber: string;
  alternativePhone?: string | null;
  identificationType?: IdentificationType | null;
  identificationNumber?: string | null;
  identificationCountry?: string | null;
  dateOfBirth?: string | null;
  occupation?: string | null;
  employer?: string | null;
  postalAddress?: string | null;
  physicalAddress?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelationship?: string | null;
  nextOfKinName?: string | null;
  nextOfKinPhone?: string | null;
  nextOfKinRelationship?: string | null;
  notes?: string | null;
}

export interface UpdateTenantRequest {
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  email?: string | null;
  phoneNumber?: string;
  alternativePhone?: string | null;
  identificationType?: IdentificationType | null;
  identificationNumber?: string | null;
  identificationCountry?: string | null;
  dateOfBirth?: string | null;
  occupation?: string | null;
  employer?: string | null;
  postalAddress?: string | null;
  physicalAddress?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelationship?: string | null;
  nextOfKinName?: string | null;
  nextOfKinPhone?: string | null;
  nextOfKinRelationship?: string | null;
  notes?: string | null;
}

export interface UpdateTenantStatusRequest {
  status: TenantStatus;
}

export interface CreateTenantDocumentRequest {
  documentType: TenantDocumentType;
  fileName: string;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
}

export interface LinkAccountRequest {
  userId: string;
}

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
  tenants: Tenant[];
  total: number;
  page: number;
  limit: number;
}
