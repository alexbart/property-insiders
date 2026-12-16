export type UnitType =
  'SINGLE_ROOM' | 'BEDSITTER' | 'STUDIO' | 'ONE_BEDROOM' | 'TWO_BEDROOM' |
  'THREE_BEDROOM' | 'FOUR_BEDROOM' | 'FIVE_PLUS_BEDROOM' | 'APARTMENT' |
  'HOUSE' | 'VILLA' | 'OFFICE' | 'SHOP' | 'WAREHOUSE' | 'OTHER';

export type UnitStatus = 'AVAILABLE' | 'OCCUPIED' | 'PENDING_VACATION' | 'PENDING_INSPECTION' | 'RESERVED' | 'UNDER_MAINTENANCE' | 'INACTIVE' | 'ARCHIVED';

export interface Unit {
  id: string;
  propertyId: string;
  buildingId: string | null;
  reference: string;
  name: string | null;
  unitType: UnitType;
  floor: number | null;
  roomNumber: string | null;
  powerMeterNumber: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  selfContained: boolean;
  hasGarden: boolean;
  hasParking: boolean;
  hasOwnCompound: boolean;
  genderNeutral: boolean;
  studentsAllowed: boolean;
  description: string | null;
  monthlyRent: string;
  depositAmount: string | null;
  status: UnitStatus;
  latitude: string | null;
  longitude: string | null;
  notes: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  building?: {
    id: string;
    name: string;
    reference: string | null;
  };
  property?: {
    id: string;
    name: string;
    reference: string;
  };
}

export interface UnitListParams {
  page?: number | undefined;
  limit?: number | undefined;
  search?: string | undefined;
  buildingId?: string | undefined;
  unitType?: UnitType | undefined;
  status?: UnitStatus | undefined;
}

export interface UnitListResponse {
  units: Unit[];
  total: number;
  page: number;
  limit: number;
}

export interface CreateUnitRequest {
  reference: string;
  name?: string | undefined;
  unitType: UnitType;
  buildingId?: string | null | undefined;
  floor?: number | undefined;
  roomNumber?: string | undefined;
  powerMeterNumber?: string | null | undefined;
  bedrooms?: number | undefined;
  bathrooms?: number | undefined;
  selfContained?: boolean | undefined;
  hasGarden?: boolean | undefined;
  hasParking?: boolean | undefined;
  hasOwnCompound?: boolean | undefined;
  genderNeutral?: boolean | undefined;
  studentsAllowed?: boolean | undefined;
  description?: string | undefined;
  monthlyRent: number;
  depositAmount?: number | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  notes?: string | undefined;
}

export interface UpdateUnitRequest {
  name?: string | undefined;
  unitType?: UnitType | undefined;
  buildingId?: string | null | undefined;
  floor?: number | undefined;
  roomNumber?: string | undefined;
  powerMeterNumber?: string | null | undefined;
  bedrooms?: number | undefined;
  bathrooms?: number | undefined;
  selfContained?: boolean | undefined;
  hasGarden?: boolean | undefined;
  hasParking?: boolean | undefined;
  hasOwnCompound?: boolean | undefined;
  genderNeutral?: boolean | undefined;
  studentsAllowed?: boolean | undefined;
  description?: string | undefined;
  monthlyRent?: number | undefined;
  depositAmount?: number | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  notes?: string | undefined;
}

export interface UpdateUnitStatusRequest {
  status: UnitStatus;
}

export const UNIT_TYPE_OPTIONS = [
  { value: 'SINGLE_ROOM', label: 'Single Room' },
  { value: 'BEDSITTER', label: 'Bedsitter' },
  { value: 'STUDIO', label: 'Studio' },
  { value: 'ONE_BEDROOM', label: '1 Bedroom' },
  { value: 'TWO_BEDROOM', label: '2 Bedroom' },
  { value: 'THREE_BEDROOM', label: '3 Bedroom' },
  { value: 'FOUR_BEDROOM', label: '4 Bedroom' },
  { value: 'FIVE_PLUS_BEDROOM', label: '5+ Bedroom' },
  { value: 'APARTMENT', label: 'Apartment' },
  { value: 'HOUSE', label: 'House' },
  { value: 'VILLA', label: 'Villa' },
  { value: 'OFFICE', label: 'Office' },
  { value: 'SHOP', label: 'Shop' },
  { value: 'WAREHOUSE', label: 'Warehouse' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const UNIT_STATUS_OPTIONS = [
  { value: 'AVAILABLE', label: 'Available' },
  { value: 'OCCUPIED', label: 'Occupied' },
  { value: 'RESERVED', label: 'Reserved' },
  { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'ARCHIVED', label: 'Archived' },
] as const;
