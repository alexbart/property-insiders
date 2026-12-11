import { apiClient } from '@/lib/api';

export type Row = Record<string, string | number | null>;
export interface ReportData {
  rows: Row[];
  columns: string[];
  total: number;
  page: number;
  limit: number;
  businessDate: string;
}
export interface Options {
  properties: Choice[];
  buildings: Choice[];
  landlords: Choice[];
}
export interface Choice {
  id: string;
  name: string;
}
export interface Tenancy {
  id: string;
  reference: string;
  leaseType: string;
  status: string;
  startDate: string;
  endDate: string | null;
  monthlyRent: string;
  depositAmount: string;
  rentDueDay: number;
  unit: {
    reference: string;
    powerMeterNumber: string | null;
    waterMeterNumber: string | null;
    property: { name: string };
    building: { name: string } | null;
  };
}
export interface Tenancies {
  tenancies: Tenancy[];
  total: number;
  page: number;
  limit: number;
  businessDate: string;
}
interface OperationalSummary {
  role: 'ADMIN' | 'LANDLORD';
  metrics: Row;
  expiryBuckets: Row;
  businessDate: string;
  classifications: Array<{ classification: string; count: number }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entity: string;
    createdAt: string;
  }>;
}
export type Dashboard =
  | OperationalSummary
  | ({ role: 'TENANT' } & Tenancies)
  | { role: 'PROPERTY_MANAGER'; assignmentConfigured: false };
export const reportLinks = [
  ['properties', 'Properties', 'portfolio:read'],
  ['landlords', 'Landlords', 'portfolio:read'],
  ['units', 'Unit inventory', 'portfolio:read'],
  ['occupancy', 'Occupancy', 'portfolio:occupancy_read'],
  ['vacancies', 'Vacancies', 'portfolio:vacancy_read'],
  ['tenants', 'Tenant register', 'portfolio:read'],
  ['lease-expiries', 'Lease expiries', 'portfolio:lease_expiry_read'],
  [
    'rental-projections',
    'Rental projections',
    'portfolio:rental_projection_read',
  ],
  [
    'ownership-projections',
    'Ownership projections',
    'portfolio:ownership_projection_read',
  ],
  ['data-quality', 'Data quality', 'portfolio:data_quality_read'],
] as const;
export type ReportKind = (typeof reportLinks)[number][0];
export const format = (
  value: string | number | null | undefined,
  key: string
) =>
  value === null || value === undefined
    ? '—'
    : key.endsWith('_rate')
      ? `${value}%`
      : key.endsWith('_rent') || key === 'projected_share'
        ? `KES ${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
        : String(value);
export const title = (key: string) =>
  key.replace(/_/g, ' ').replace(/^./, (first) => first.toUpperCase());

export const portfolioApi = {
  dashboard: async () =>
    (await apiClient.get<Dashboard>('/dashboard/summary')).data,
  report: async (kind: ReportKind, params: Record<string, string>) =>
    (await apiClient.get<ReportData>(`/portfolio/${kind}`, { params })).data,
  options: async (params: Record<string, string>) =>
    (await apiClient.get<Options>('/portfolio/options', { params })).data,
  portfolio: async () =>
    (
      await apiClient.get<{ properties: ReportData; ownership: ReportData }>(
        '/me/portfolio'
      )
    ).data,
  tenancies: async (page: number) =>
    (await apiClient.get<Tenancies>('/me/tenancies', { params: { page } }))
      .data,
  export: async (kind: ReportKind, params: Record<string, string>) =>
    (
      await apiClient.get<Blob>(`/portfolio/exports/${kind}`, {
        params,
        responseType: 'blob',
      })
    ).data,
};
