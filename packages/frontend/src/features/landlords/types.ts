export type LandlordType = 'INDIVIDUAL' | 'CORPORATE';
export type LandlordStatus = 'ACTIVE' | 'INACTIVE';

export interface Landlord {
  id: string;
  type: LandlordType;
  name: string;
  email: string | null;
  phone: string | null;
  identification: string | null;
  registrationNo: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  notes: string | null;
  status: LandlordStatus;
  userId: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LandlordListParams {
  page?: number;
  limit?: number;
  search?: string;
  type?: LandlordType;
  status?: LandlordStatus;
}

export interface LandlordListResponse {
  landlords: Landlord[];
  total: number;
  page: number;
  limit: number;
}

export interface CreateLandlordRequest {
  type: LandlordType;
  name: string;
  email?: string;
  phone?: string;
  identification?: string;
  registrationNo?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  notes?: string;
  userId?: string;
}

export interface UpdateLandlordRequest {
  name?: string;
  email?: string;
  phone?: string;
  identification?: string;
  registrationNo?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  notes?: string;
  userId?: string;
}

export interface UpdateLandlordStatusRequest {
  status: LandlordStatus;
}
