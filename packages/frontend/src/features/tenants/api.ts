import { apiClient } from '@/lib/api';
import type {
  Tenant,
  TenantListParams,
  TenantListResponse,
  CreateTenantRequest,
  UpdateTenantRequest,
  UpdateTenantStatusRequest,
  CreateTenantDocumentRequest,
  LinkAccountRequest,
  TenantDocument,
} from '@/features/tenants/types';

export const tenantsApi = {
  mine: async (): Promise<
    Pick<
      Tenant,
      | 'reference'
      | 'firstName'
      | 'middleName'
      | 'lastName'
      | 'email'
      | 'phoneNumber'
    >
  > =>
    (
      await apiClient.get<
        Pick<
          Tenant,
          | 'reference'
          | 'firstName'
          | 'middleName'
          | 'lastName'
          | 'email'
          | 'phoneNumber'
        >
      >('/tenants/me')
    ).data,

  history: async (
    id: string
  ): Promise<Array<{ id: string; action: string; createdAt: string }>> =>
    (
      await apiClient.get<{
        events: Array<{ id: string; action: string; createdAt: string }>;
      }>(`/tenants/${id}/audit`)
    ).data.events,
  list: async (params?: TenantListParams): Promise<TenantListResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', params.page.toString());
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.search) searchParams.set('search', params.search);
    if (params?.sort) searchParams.set('sort', params.sort);
    if (params?.status) searchParams.set('status', params.status);
    if (params?.identificationType)
      searchParams.set('identificationType', params.identificationType);

    const response = await apiClient.get<TenantListResponse>(
      `/tenants?${searchParams.toString()}`
    );
    return response.data;
  },

  get: async (id: string): Promise<Tenant> => {
    const response = await apiClient.get<Tenant>(`/tenants/${id}`);
    return response.data;
  },

  create: async (data: CreateTenantRequest): Promise<Tenant> => {
    const response = await apiClient.post<Tenant>('/tenants', data);
    return response.data;
  },

  update: async (id: string, data: UpdateTenantRequest): Promise<Tenant> => {
    const response = await apiClient.patch<Tenant>(`/tenants/${id}`, data);
    return response.data;
  },

  updateStatus: async (
    id: string,
    data: UpdateTenantStatusRequest
  ): Promise<Tenant> => {
    const response = await apiClient.patch<Tenant>(
      `/tenants/${id}/status`,
      data
    );
    return response.data;
  },

  listDocuments: async (
    tenantId: string,
    params?: { page?: number; limit?: number }
  ): Promise<{
    documents: TenantDocument[];
    total: number;
    page: number;
    limit: number;
  }> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', params.page.toString());
    if (params?.limit) searchParams.set('limit', params.limit.toString());

    const response = await apiClient.get<{
      documents: TenantDocument[];
      total: number;
      page: number;
      limit: number;
    }>(`/tenants/${tenantId}/documents?${searchParams.toString()}`);
    return response.data;
  },

  createDocument: async (
    tenantId: string,
    data: CreateTenantDocumentRequest
  ): Promise<TenantDocument> => {
    const response = await apiClient.post<TenantDocument>(
      `/tenants/${tenantId}/documents`,
      data
    );
    return response.data;
  },

  deleteDocument: async (
    tenantId: string,
    documentId: string
  ): Promise<void> => {
    await apiClient.delete(`/tenants/${tenantId}/documents/${documentId}`);
  },

  linkAccount: async (
    tenantId: string,
    data: LinkAccountRequest
  ): Promise<Tenant> => {
    const response = await apiClient.post<Tenant>(
      `/tenants/${tenantId}/link-account`,
      data
    );
    return response.data;
  },

  unlinkAccount: async (tenantId: string): Promise<Tenant> => {
    const response = await apiClient.delete<Tenant>(
      `/tenants/${tenantId}/link-account`
    );
    return response.data;
  },
};
