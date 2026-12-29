import type { AuthMeResponse } from './types';

export async function logout(): Promise<void> {
  const { apiClient } = await import('@/lib/api');
  await apiClient.post<void>('/auth/logout');
}

export async function fetchCurrentUser(): Promise<AuthMeResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<AuthMeResponse>('/auth/me');
  return response.data;
}
