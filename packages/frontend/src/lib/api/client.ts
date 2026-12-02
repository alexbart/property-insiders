import type { AxiosInstance, AxiosError, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import axios from 'axios';
import { env } from './env';
import { getLocalUatToken, localUatOrigin, uatPasswordEnabled } from '@/lib/uat-password';
import { supabase } from '@/lib/supabase/client';

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

export interface ApiSuccessResponse<T> {
  data: T;
  meta?: {
    requestId: string;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

class ApiClient {
  protected client: AxiosInstance;
  private requestId: string | null = null;

  constructor() {
    this.client = axios.create({
      baseURL: env.VITE_API_URL,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.setupInterceptors();
  }

  setBaseURL(baseURL: string): void {
    this.client.defaults.baseURL = baseURL;
  }

  private async getAccessToken(): Promise<string | null> {
    if (!supabase) return null;
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }

  private setupInterceptors(): void {
    this.client.interceptors.request.use(
      async (config: InternalAxiosRequestConfig) => {
        // Add request ID if available
        if (this.requestId) {
          config.headers['X-Request-ID'] = this.requestId;
        }

        // Add Supabase access token for authenticated requests
        const token = uatPasswordEnabled
          ? getLocalUatToken(localUatOrigin(new URL(config.url ?? '', config.baseURL).href))
          : await this.getAccessToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }

        return config;
      },
      (error) => Promise.reject(error)
    );

    this.client.interceptors.response.use(
      (response) => response,
      (error: AxiosError<ApiErrorResponse>) => {
        // Handle 401 - Session expired
        if (error.response?.status === 401) {
          // Dispatch custom event for session expiration
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('session:expired'));
          }
        }

        if (error.response?.data.error) {
          const apiError = new Error(error.response.data.error.message) as Error & {
            code: string;
            status: number;
            requestId: string;
            details?: unknown;
          };
          apiError.code = error.response.data.error.code;
          apiError.status = error.response.status;
          apiError.requestId = error.response.data.error.requestId;
          apiError.details = error.response.data.error.details;
          return Promise.reject(apiError);
        }

        const networkError = new Error(
          error.message || 'Network error occurred'
        ) as Error & { code: string; status: number };
        networkError.code = 'NETWORK_ERROR';
        networkError.status = 0;
        return Promise.reject(networkError);
      }
    );
  }

  setRequestId(requestId: string): void {
    this.requestId = requestId;
  }

  clearRequestId(): void {
    this.requestId = null;
  }

  async get<T>(url: string, config?: AxiosRequestConfig): Promise<ApiSuccessResponse<T>> {
    const response = await this.client.get<T, ApiSuccessResponse<T>>(url, config);
    return response;
  }

  async post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<ApiSuccessResponse<T>> {
    const response = await this.client.post<T, ApiSuccessResponse<T>>(url, data, config);
    return response;
  }

  async put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<ApiSuccessResponse<T>> {
    const response = await this.client.put<T, ApiSuccessResponse<T>>(url, data, config);
    return response;
  }

  async patch<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<ApiSuccessResponse<T>> {
    const response = await this.client.patch<T, ApiSuccessResponse<T>>(url, data, config);
    return response;
  }

  async delete<T>(url: string, config?: AxiosRequestConfig): Promise<ApiSuccessResponse<T>> {
    const response = await this.client.delete<T, ApiSuccessResponse<T>>(url, config);
    return response;
  }
}

export const apiClient = new ApiClient();

export function createApiClient(baseURL?: string): ApiClient {
  const client = new ApiClient();
  if (baseURL) {
    client.setBaseURL(baseURL);
  }
  return client;
}