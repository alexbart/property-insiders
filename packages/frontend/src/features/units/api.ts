import { apiClient } from '@/lib/api';
import type { Unit, UnitListParams, UnitListResponse, CreateUnitRequest, UpdateUnitRequest, UpdateUnitStatusRequest } from '@/features/units/types';

export const unitsApi = {
  listByProperty: async (propertyId: string, params?: UnitListParams): Promise<UnitListResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', params.page.toString());
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.search) searchParams.set('search', params.search);
    if (params?.buildingId) searchParams.set('buildingId', params.buildingId);
    if (params?.unitType) searchParams.set('unitType', params.unitType);
    if (params?.status) searchParams.set('status', params.status);

    const response = await apiClient.get<UnitListResponse>(`/properties/${propertyId}/units?${searchParams.toString()}`);
    return response.data;
  },

  listByBuilding: async (buildingId: string, params?: UnitListParams): Promise<UnitListResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', params.page.toString());
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.search) searchParams.set('search', params.search);
    if (params?.unitType) searchParams.set('unitType', params.unitType);
    if (params?.status) searchParams.set('status', params.status);

    const response = await apiClient.get<UnitListResponse>(`/buildings/${buildingId}/units?${searchParams.toString()}`);
    return response.data;
  },

  get: async (id: string): Promise<Unit> => {
    const response = await apiClient.get<Unit>(`/properties/units/${id}`);
    return response.data;
  },

  create: async (propertyId: string, data: CreateUnitRequest): Promise<Unit> => {
    const response = await apiClient.post<Unit>(`/properties/${propertyId}/units`, data);
    return response.data;
  },

  update: async (id: string, data: UpdateUnitRequest): Promise<Unit> => {
    const response = await apiClient.patch<Unit>(`/properties/units/${id}`, data);
    return response.data;
  },

  updateStatus: async (id: string, data: UpdateUnitStatusRequest): Promise<Unit> => {
    const response = await apiClient.patch<Unit>(`/properties/units/${id}/status`, data);
    return response.data;
  },
};
