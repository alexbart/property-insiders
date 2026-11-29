export type PropertyClassification = 'RESIDENTIAL' | 'COMMERCIAL' | 'MIXED_USE' | 'LAND' | 'INDUSTRIAL';
export type PropertyType = 'APARTMENT' | 'HOUSE' | 'VILLA' | 'TOWNHOUSE' | 'CONDOMINIUM' | 'OFFICE' | 'RETAIL' | 'WAREHOUSE' | 'LAND_PARCEL' | 'OTHER';
export type PropertyStatus = 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'PENDING_VERIFICATION' | 'ARCHIVED';

export interface Property {
  id: string;
  reference: string;
  name: string;
  description: string | null;
  classification: PropertyClassification;
  type: PropertyType;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  county: string | null;
  subCounty: string | null;
  postalCode: string | null;
  country: string | null;
  postalAddressLine1: string | null;
  postalAddressLine2: string | null;
  postalCity: string | null;
  postalCounty: string | null;
  postalPostalCode: string | null;
  postalCountry: string | null;
  latitude: string | null;
  longitude: string | null;
  status: PropertyStatus;
  notes: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  media?: PropertyMedia[];
  ownershipShares?: OwnershipShare[];
}

export interface PropertyMedia {
  id: string;
  propertyId: string;
  storageKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  isPrimary: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface OwnershipShare {
  id: string;
  propertyId: string;
  landlordId: string;
  percentage: string;
  startDate: string;
  endDate: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  landlord?: {
    id: string;
    name: string;
    type: 'INDIVIDUAL' | 'CORPORATE';
    email: string | null;
    phone: string | null;
  };
}

export interface PropertyListParams {
  page?: number;
  limit?: number;
  search?: string;
  classification?: PropertyClassification;
  type?: PropertyType;
  status?: PropertyStatus;
  county?: string;
  subCounty?: string;
  city?: string;
}

export interface PropertyListResponse {
  properties: Property[];
  total: number;
  page: number;
  limit: number;
}

export interface CreatePropertyRequest {
  name: string;
  description?: string;
  classification?: PropertyClassification;
  type?: PropertyType;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  county?: string;
  subCounty?: string;
  postalCode?: string;
  country?: string;
  postalAddressLine1?: string;
  postalAddressLine2?: string;
  postalCity?: string;
  postalCounty?: string;
  postalPostalCode?: string;
  postalCountry?: string;
  latitude?: number;
  longitude?: number;
  notes?: string;
  ownershipShares?: Array<{
    landlordId: string;
    percentage: number;
    startDate: string;
    endDate?: string;
    notes?: string;
  }>;
}

export interface UpdatePropertyRequest {
  name?: string;
  description?: string;
  classification?: PropertyClassification;
  type?: PropertyType;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  county?: string;
  subCounty?: string;
  postalCode?: string;
  country?: string;
  postalAddressLine1?: string;
  postalAddressLine2?: string;
  postalCity?: string;
  postalCounty?: string;
  postalPostalCode?: string;
  postalCountry?: string;
  latitude?: number;
  longitude?: number;
  notes?: string;
}

export interface UpdatePropertyStatusRequest {
  status: PropertyStatus;
}

export interface CreateOwnershipShareRequest {
  landlordId: string;
  percentage: number;
  startDate: string;
  endDate?: string;
  notes?: string;
}

export interface UpdateOwnershipShareRequest {
  percentage?: number;
  startDate?: string;
  endDate?: string | null;
  notes?: string;
}

export interface EndOwnershipShareRequest {
  endDate: string;
}

export interface OwnershipShareListParams {
  page?: number;
  limit?: number;
  landlordId?: string;
  activeOnly?: boolean;
}

export interface OwnershipShareListResponse {
  ownershipShares: OwnershipShare[];
  total: number;
  page: number;
  limit: number;
}

export const PROPERTY_CLASSIFICATION_OPTIONS = [
  { value: 'RESIDENTIAL', label: 'Residential' },
  { value: 'COMMERCIAL', label: 'Commercial' },
  { value: 'MIXED_USE', label: 'Mixed Use' },
  { value: 'LAND', label: 'Land' },
  { value: 'INDUSTRIAL', label: 'Industrial' },
] as const;

export const PROPERTY_TYPE_OPTIONS: Record<PropertyClassification, Array<{ value: PropertyType; label: string }>> = {
  RESIDENTIAL: [
    { value: 'APARTMENT', label: 'Apartment' },
    { value: 'HOUSE', label: 'House' },
    { value: 'VILLA', label: 'Villa' },
    { value: 'TOWNHOUSE', label: 'Townhouse' },
    { value: 'CONDOMINIUM', label: 'Condominium' },
  ],
  COMMERCIAL: [
    { value: 'OFFICE', label: 'Office' },
    { value: 'RETAIL', label: 'Retail' },
    { value: 'WAREHOUSE', label: 'Warehouse' },
  ],
  MIXED_USE: [
    { value: 'APARTMENT', label: 'Apartment' },
    { value: 'HOUSE', label: 'House' },
    { value: 'VILLA', label: 'Villa' },
    { value: 'TOWNHOUSE', label: 'Townhouse' },
    { value: 'CONDOMINIUM', label: 'Condominium' },
    { value: 'OFFICE', label: 'Office' },
    { value: 'RETAIL', label: 'Retail' },
  ],
  LAND: [
    { value: 'LAND_PARCEL', label: 'Land Parcel' },
  ],
  INDUSTRIAL: [
    { value: 'WAREHOUSE', label: 'Warehouse' },
    { value: 'OTHER', label: 'Other' },
  ],
};

export const PROPERTY_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
  { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
  { value: 'ARCHIVED', label: 'Archived' },
] as const;
