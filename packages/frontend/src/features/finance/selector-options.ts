import { apiClient } from '@/lib/api';
import { tenantsApi } from '@/features/tenants/api';
import { listProperties } from '@/features/properties/api';

export async function findFinanceTenants(search: string) {
  const { tenants } = await tenantsApi.list({ search, limit: 25 });
  return tenants.map(({ id, reference, firstName, middleName, lastName }) => ({
    id,
    label: reference + ' · ' + [firstName, middleName, lastName].filter(Boolean).join(' '),
  }));
}

export async function findFinanceProperties(search: string) {
  const { properties } = await listProperties({ search, limit: 25 });
  return properties.map(({ id, reference, name }) => ({ id, label: reference + ' · ' + name }));
}

type LedgerKind = 'PAYMENT' | 'ALLOCATION' | 'RENT_CHARGE' | 'PENALTY' | 'ADJUSTMENT';
export async function findLedgerRecords(
  kind: LedgerKind,
  search: string,
  obligationId?: string,
) {
  const { data } = await apiClient.get<{
    rows: Array<{ id: string; reference: string; amount: string }>;
  }>('/finance/ledger', { params: { kind, search, obligationId, limit: 25 } });
  return data.rows.map(({ id, reference, amount }) => ({
    id, label: reference + ' · KES ' + amount,
  }));
}

export function findPayments(search: string) {
  return findLedgerRecords('PAYMENT', search);
}

type EvidenceReview = {
  id: string;
  kind: string;
  outcome: string;
  tenantId: string | null;
  documentReference: string;
  eventReference: string | null;
  reviewedAt: string;
};

export async function findVerifiedReviews(
  paymentId: string,
  kind: string,
  search: string,
  tenantId?: string,
) {
  const options: Array<{ id: string; label: string }> = [];
  const seen = new Set<string | null>();
  const term = search.toLowerCase();

  for (let page = 1; options.length < 25; page++) {
    const { data } = await apiClient.get<{ rows: EvidenceReview[]; hasMore: boolean }>(
      '/finance/evidence-reviews', { params: { paymentId, page } },
    );
    for (const row of data.rows) {
      if (row.kind !== kind || (tenantId && row.tenantId !== tenantId)) continue;
      const subject = kind === 'ATTRIBUTION' ? row.tenantId : row.eventReference;
      if (seen.has(subject)) continue;
      seen.add(subject);
      const label = [row.documentReference, row.eventReference, row.reviewedAt.slice(0, 10)].filter(Boolean).join(' · ');
      if (row.outcome === 'VERIFIED' && label.toLowerCase().includes(term)) options.push({ id: row.id, label });
    }
    if (!data.hasMore || (kind === 'ATTRIBUTION' && seen.size)) break;
  }
  return options.slice(0, 25);
}
