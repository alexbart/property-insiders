export type {
  Role,
  RoleListParams,
  RoleListResponse,
  AssignPermissionsRequest,
} from './types';

import type {
  Role,
  RoleListParams,
  RoleListResponse,
  AssignPermissionsRequest,
} from './types';

export async function listRoles(params: RoleListParams = {}): Promise<RoleListResponse> {
  const { apiClient } = await import('@/lib/api');
  const searchParams = new URLSearchParams();

  if (params.page) searchParams.set('page', params.page.toString());
  if (params.limit) searchParams.set('limit', params.limit.toString());
  if (params.search) searchParams.set('search', params.search);

  const queryString = searchParams.toString();
  const url = `/roles${queryString ? `?${queryString}` : ''}`;

  const response = await apiClient.get<RoleListResponse>(url);
  return response.data;
}

export async function getRole(id: string): Promise<Role> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<Role>(`/roles/${id}`);
  return response.data;
}

export async function assignPermissions(id: string, data: AssignPermissionsRequest): Promise<Role> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.put<Role>(`/roles/${id}/permissions`, data);
  return response.data;
}