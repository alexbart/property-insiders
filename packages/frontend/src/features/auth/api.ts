import type { LoginRequest, LoginResponse, AuthMeResponse, PasswordRecoveryRequest, PasswordRecoveryResponse, UpdateProfileRequest } from './types';

export async function login(data: LoginRequest): Promise<LoginResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<LoginResponse>('/auth/login', data);
  return response.data;
}

export async function logout(): Promise<void> {
  const { apiClient } = await import('@/lib/api');
  await apiClient.post<void>('/auth/logout');
}

export async function fetchCurrentUser(): Promise<AuthMeResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<AuthMeResponse>('/auth/me');
  return response.data;
}

export async function requestPasswordRecovery(data: PasswordRecoveryRequest): Promise<PasswordRecoveryResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.post<PasswordRecoveryResponse>('/auth/password/recovery', data);
  return response.data;
}

export async function updateProfile(data: UpdateProfileRequest): Promise<AuthMeResponse> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.patch<AuthMeResponse>('/auth/me', data);
  return response.data;
}