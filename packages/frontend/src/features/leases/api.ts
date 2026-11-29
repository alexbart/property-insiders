import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';

export const statuses = [
  'DRAFT',
  'SCHEDULED',
  'ACTIVE',
  'EXPIRED',
  'TERMINATED',
  'CANCELLED',
] as const;
export type LeaseStatus = (typeof statuses)[number];
export interface Terms {
  leaseType: 'FIXED_TERM' | 'PERIODIC';
  startDate: string;
  endDate: string | null;
  monthlyRent: string;
  depositAmount: string;
  rentDueDay: number;
  moveInDate?: string | null;
  signedDate?: string | null;
  notes?: string | null;
  terms?: string | null;
}
export interface Lease extends Terms {
  id: string;
  reference: string;
  tenantId?: string;
  tenant?: {
    id: string;
    reference: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phoneNumber: string;
  };
  unitId: string;
  unit: {
    id: string;
    reference: string;
    status: string;
    property: { id: string; name: string };
    building: { id: string; name: string } | null;
  };
  status: LeaseStatus;
  previousLeaseId: string | null;
  actualEndDate: string | null;
}
export type Draft = Terms & { tenantId: string; unitId: string };
export interface LeaseListing {
  leases: Lease[];
  total: number;
  page: number;
  limit: number;
}
export interface LeaseDocument {
  id: string;
  documentType: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}
export interface LeaseAuditEvent {
  id: string;
  action: string;
  createdAt: string;
}
export const money = (value: string) =>
  new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(
    Number(value)
  );
export const message = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'The lease request failed.')
    : 'The lease request failed.';
export const leaseApi = {
  list: async (params: Record<string, string | number>, resource = '/leases') =>
    (await apiClient.get<LeaseListing>(resource, { params })).data,
  get: async (id: string) => (await apiClient.get<Lease>(`/leases/${id}`)).data,
  create: async (input: Draft) =>
    (await apiClient.post<Lease>('/leases', input)).data,
  edit: async (id: string, input: Draft) =>
    (await apiClient.patch<Lease>(`/leases/${id}`, input)).data,
  renew: async (id: string, input: Terms) =>
    (await apiClient.post<Lease>(`/leases/${id}/renew`, input)).data,
  action: async (
    id: string,
    action: 'activate' | 'terminate' | 'cancel',
    reason?: string
  ) =>
    (
      await apiClient.post<Lease>(
        `/leases/${id}/${action}`,
        reason ? { reason } : {}
      )
    ).data,
  availability: async (input: {
    unitId: string;
    startDate: string;
    endDate: string | null;
    leaseId?: string;
    previousLeaseId?: string;
  }) =>
    (
      await apiClient.get<{ available: boolean; reason: string | null }>(
        '/leases/availability',
        { params: input }
      )
    ).data,
  documents: async (id: string) =>
    (
      await apiClient.get<{ documents: LeaseDocument[] }>(
        `/leases/${id}/documents`
      )
    ).data.documents,
  addDocument: async (id: string, data: Record<string, string | number>) =>
    apiClient.post(`/leases/${id}/documents`, data),
  removeDocument: async (id: string, documentId: string) =>
    apiClient.delete(`/leases/${id}/documents/${documentId}`),
  audit: async (id: string) =>
    (await apiClient.get<{ events: LeaseAuditEvent[] }>(`/leases/${id}/audit`))
      .data.events,
  handover: async (id: string, step: 'vacated' | 'ready') =>
    apiClient.post<{ id: string; status: string }>(
      `/units/${id}/lease-handover`,
      { step }
    ),
  process: async () =>
    (
      await apiClient.post<{
        results: Array<{ id: string; status?: string; blocked?: string }>;
      }>('/leases/process')
    ).data.results,
};
