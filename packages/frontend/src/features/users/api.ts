import type {
  User,
  UserListParams,
  UserListResponse,
  RoleListResponse,
  CreateUserRequest,
  UpdateUserRequest,
  UpdateUserStatusRequest,
  AssignRolesRequest,
  UserRolesResponse,
} from './types';

export async function listUsers(params: UserListParams = {}): Promise<UserListResponse> {
  const { apiClient } = await import('@/lib/api');
  const searchParams = new URLSearchParams();
  
  if (params.page) searchParams.set('page', params.page.toString());
  if (params.limit) searchParams.set('limit', params.limit.toString());
  if (params.search) searchParams.set('search', params.search);
  if (params.status) searchParams.set('status', params.status);
  if (params.role) searchParams.set('role', params.role);
  
  const queryString = searchParams.toString();
  const url = `/users${queryString ? `?${queryString}` : ''}`;
  
  const response = await apiClient.get<UserListResponse>(url);
  return response.data;
}

export async function getUser(id: string): Promise<User> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<User>(`/users/${id}`);
  return response.data;
}

export async function createUser(data: CreateUserRequest): Promise<User> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<User>('/users', data);
  return response.data;
}

export async function updateUser(id: string, data: UpdateUserRequest): Promise<User> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<User>(`/users/${id}`, data);
  return response.data;
}

export async function changeHostedPassword(id: string, password: string): Promise<void> {
  const { apiClient } = await import('@/lib/api');
  await apiClient.post(`/users/${id}/password`, { password });
}

export async function updateUserStatus(id: string, data: UpdateUserStatusRequest): Promise<User> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<User>(`/users/${id}/status`, data);
  return response.data;
}

export async function assignRoles(id: string, data: AssignRolesRequest): Promise<UserRolesResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.put<UserRolesResponse>(`/users/${id}/roles`, data);
  return response.data;
}

export async function listRoles(): Promise<RoleListResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<RoleListResponse>('/roles');
  return response.data;
}