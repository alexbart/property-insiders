import { apiClient } from '@/lib/api';
import type { Building, BuildingListParams, BuildingListResponse, CreateBuildingRequest, UpdateBuildingRequest, UpdateBuildingStatusRequest } from '@/features/buildings/types';

export const buildingsApi = {
  list: async (propertyId: string, params?: BuildingListParams): Promise<BuildingListResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', params.page.toString());
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.search) searchParams.set('search', params.search);
    if (params?.status) searchParams.set('status', params.status);

    const response = await apiClient.get<BuildingListResponse>(`/properties/${propertyId}/buildings?${searchParams.toString()}`);
    return response.data;
  },

  get: async (id: string): Promise<Building> => {
    const response = await apiClient.get<Building>(`/properties/buildings/${id}`);
    return response.data;
  },

  create: async (propertyId: string, data: CreateBuildingRequest): Promise<Building> => {
    const response = await apiClient.post<Building>(`/properties/${propertyId}/buildings`, data);
    return response.data;
  },

  update: async (id: string, data: UpdateBuildingRequest): Promise<Building> => {
    const response = await apiClient.patch<Building>(`/properties/buildings/${id}`, data);
    return response.data;
  },

  updateStatus: async (id: string, data: UpdateBuildingStatusRequest): Promise<Building> => {
    const response = await apiClient.patch<Building>(`/properties/buildings/${id}/status`, data);
    return response.data;
  },
};
