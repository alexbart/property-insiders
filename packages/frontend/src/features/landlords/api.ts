export type {
  Landlord,
  LandlordListParams,
  LandlordListResponse,
  CreateLandlordRequest,
  UpdateLandlordRequest,
  UpdateLandlordStatusRequest,
} from './types';

import type {
  Landlord,
  LandlordListParams,
  LandlordListResponse,
  CreateLandlordRequest,
  UpdateLandlordRequest,
  UpdateLandlordStatusRequest,
} from './types';

export async function listLandlords(params: LandlordListParams = {}): Promise<LandlordListResponse> {
  const { apiClient } = await import('@/lib/api');
  const searchParams = new URLSearchParams();

  if (params.page) searchParams.set('page', params.page.toString());
  if (params.limit) searchParams.set('limit', params.limit.toString());
  if (params.search) searchParams.set('search', params.search);
  if (params.type) searchParams.set('type', params.type);
  if (params.status) searchParams.set('status', params.status);

  const queryString = searchParams.toString();
  const url = `/landlords${queryString ? `?${queryString}` : ''}`;

  const response = await apiClient.get<LandlordListResponse>(url);
  return response.data;
}

export async function getLandlord(id: string): Promise<Landlord> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<Landlord>(`/landlords/${id}`);
  return response.data;
}

export async function createLandlord(data: CreateLandlordRequest): Promise<Landlord> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<Landlord>('/landlords', data);
  return response.data;
}

export async function updateLandlord(id: string, data: UpdateLandlordRequest): Promise<Landlord> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<Landlord>(`/landlords/${id}`, data);
  return response.data;
}

export async function updateLandlordStatus(id: string, data: UpdateLandlordStatusRequest): Promise<Landlord> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<Landlord>(`/landlords/${id}/status`, data);
  return response.data;
}
