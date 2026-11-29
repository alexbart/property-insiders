export type BuildingStatus = 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'ARCHIVED';

export interface Building {
  id: string;
  propertyId: string;
  name: string;
  reference: string | null;
  description: string | null;
  floors: number | null;
  address: string | null;
  latitude: string | null;
  longitude: string | null;
  status: BuildingStatus;
  notes: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  property?: {
    id: string;
    name: string;
    reference: string;
  };
  unitCount?: number;
  activeUnitCount?: number;
}

export interface BuildingListParams {
  page?: number | undefined;
  limit?: number | undefined;
  search?: string | undefined;
  status?: BuildingStatus | undefined;
}

export interface BuildingListResponse {
  buildings: Building[];
  total: number;
  page: number;
  limit: number;
}

export interface CreateBuildingRequest {
  name: string;
  reference?: string | undefined;
  description?: string | undefined;
  floors?: number | undefined;
  address?: string | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  notes?: string | undefined;
}

export interface UpdateBuildingRequest {
  name?: string | undefined;
  reference?: string | null | undefined;
  description?: string | undefined;
  floors?: number | undefined;
  address?: string | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  notes?: string | undefined;
}

export interface UpdateBuildingStatusRequest {
  status: BuildingStatus;
}

export const BUILDING_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
  { value: 'ARCHIVED', label: 'Archived' },
] as const;
