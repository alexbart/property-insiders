export type {
  Property,
  PropertyMedia,
  OwnershipShare,
  PropertyListParams,
  PropertyListResponse,
  CreatePropertyRequest,
  UpdatePropertyRequest,
  UpdatePropertyStatusRequest,
  CreateOwnershipShareRequest,
  UpdateOwnershipShareRequest,
  EndOwnershipShareRequest,
  OwnershipShareListParams,
  OwnershipShareListResponse,
  PropertyClassification,
  PropertyType,
  PropertyStatus,
} from './types';

import type {
  Property,
  OwnershipShare,
  PropertyListParams,
  PropertyListResponse,
  CreatePropertyRequest,
  UpdatePropertyRequest,
  UpdatePropertyStatusRequest,
  CreateOwnershipShareRequest,
  UpdateOwnershipShareRequest,
  EndOwnershipShareRequest,
  OwnershipShareListParams,
  OwnershipShareListResponse,
} from './types';

export {
  PROPERTY_CLASSIFICATION_OPTIONS,
  PROPERTY_TYPE_OPTIONS,
  PROPERTY_STATUS_OPTIONS,
} from './types';

export async function listProperties(params: PropertyListParams = {}): Promise<PropertyListResponse> {
  const { apiClient } = await import('@/lib/api');
  const searchParams = new URLSearchParams();

  if (params.page) searchParams.set('page', params.page.toString());
  if (params.limit) searchParams.set('limit', params.limit.toString());
  if (params.search) searchParams.set('search', params.search);
  if (params.classification) searchParams.set('classification', params.classification);
  if (params.type) searchParams.set('type', params.type);
  if (params.status) searchParams.set('status', params.status);
  if (params.county) searchParams.set('county', params.county);
  if (params.subCounty) searchParams.set('subCounty', params.subCounty);
  if (params.city) searchParams.set('city', params.city);

  const queryString = searchParams.toString();
  const url = `/properties${queryString ? `?${queryString}` : ''}`;

  const response = await apiClient.get<PropertyListResponse>(url);
  return response.data;
}

export async function getProperty(id: string): Promise<Property> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<Property>(`/properties/${id}`);
  return response.data;
}

export async function createProperty(data: CreatePropertyRequest): Promise<Property> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<Property>('/properties', data);
  return response.data;
}

export async function updateProperty(id: string, data: UpdatePropertyRequest): Promise<Property> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<Property>(`/properties/${id}`, data);
  return response.data;
}

export async function updatePropertyStatus(id: string, data: UpdatePropertyStatusRequest): Promise<Property> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<Property>(`/properties/${id}/status`, data);
  return response.data;
}

export async function listOwnershipShares(propertyId: string, params: OwnershipShareListParams = {}): Promise<OwnershipShareListResponse> {
  const { apiClient } = await import('@/lib/api');
  const searchParams = new URLSearchParams();

  if (params.page) searchParams.set('page', params.page.toString());
  if (params.limit) searchParams.set('limit', params.limit.toString());
  if (params.landlordId) searchParams.set('landlordId', params.landlordId);
  if (params.activeOnly) searchParams.set('activeOnly', 'true');

  const queryString = searchParams.toString();
  const url = `/properties/${propertyId}/owners${queryString ? `?${queryString}` : ''}`;

  const response = await apiClient.get<OwnershipShareListResponse>(url);
  return response.data;
}

export async function addOwnershipShare(propertyId: string, data: CreateOwnershipShareRequest): Promise<OwnershipShare> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<OwnershipShare>(`/properties/${propertyId}/owners`, data);
  return response.data;
}

export async function updateOwnershipShare(propertyId: string, ownershipId: string, data: UpdateOwnershipShareRequest): Promise<OwnershipShare> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<OwnershipShare>(`/properties/${propertyId}/owners/${ownershipId}`, data);
  return response.data;
}

export async function endOwnershipShare(propertyId: string, ownershipId: string, data: EndOwnershipShareRequest): Promise<OwnershipShare> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<OwnershipShare>(`/properties/${propertyId}/owners/${ownershipId}/end`, data);
  return response.data;
}

export async function listLandlordsForSelection(): Promise<Array<{ id: string; name: string; type: 'INDIVIDUAL' | 'CORPORATE' }>> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<{ landlords: Array<{ id: string; name: string; type: 'INDIVIDUAL' | 'CORPORATE' }> }>('/landlords?limit=100&status=ACTIVE');
  return response.data.landlords;
}
