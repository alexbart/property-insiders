export interface HealthStatus {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptime?: number;
  checks?: Record<string, {
    status: 'ok' | 'degraded' | 'down';
    latency?: string;
    error?: string;
  } | null>;
}

export async function fetchHealth(): Promise<HealthStatus> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<HealthStatus>('/health');
  return response.data;
}

export async function fetchReadiness(): Promise<HealthStatus> {
  const { apiClient } = await import('@/lib/api');
  const response = await apiClient.get<HealthStatus>('/health/ready');
  return response.data;
}