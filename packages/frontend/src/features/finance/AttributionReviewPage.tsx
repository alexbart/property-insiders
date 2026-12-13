import { EntitySelector } from '@/components/ui/EntitySelector';
import { buildingsApi } from '@/features/buildings/api';
import { unitsApi } from '@/features/units/api';
import { findFinanceProperties, findLedgerRecords } from './selector-options';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';

const endpoint = '/finance/attribution';
const control = 'block w-full rounded border px-2 py-1';
type Mapping = {
  unitId: string;
  propertyId: string;
  buildingId: string | null;
};
type Review = {
  id: string;
  decision: string;
  recordedAt: string;
  actorId: string;
  evidenceReference: string;
  reason: string;
};
type Charge = {
  id: string;
  reference: string;
  periodStart: string;
  periodEnd: string;
  billedUnitId: string | null;
  billedUnit: (Omit<Mapping, 'unitId'> & { id: string }) | null;
  latestReviewId: string | null;
  attributionSnapshot:
    (Mapping & { capturedAt: string; requiresReview: boolean }) | null;
  attributionReviews: Review[];
  lease: { unit: Omit<Mapping, 'unitId'> & { id: string } };
};
type Exception = {
  chargeId: string;
  reference: string;
  kind: string;
  status: string;
  signedOutstanding: string;
};
type Exceptions = {
  rows: Exception[];
  total: number;
  limit: number;
  page: number;
  recordedThrough: string;
  rentOutstanding: string;
  penaltyOutstanding: string;
};
const explain = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'Attribution request failed.')
    : 'Attribution request failed.';
const labels: Record<string, string> = {
  MISSING_HISTORICAL_ATTRIBUTION: 'Historical mapping missing',
  DISPUTED: 'Attribution disputed',
  POSTING_SNAPSHOT_REQUIRES_REVIEW: 'Posting mapping requires evidence',
};

const findCharges = (query: string) => findLedgerRecords('RENT_CHARGE', query);

export function AttributionReviewPage() {
  const { hasPermission } = useAuth();
  const [exception, setException] = useState<Exceptions>();
  const [charge, setCharge] = useState<Charge>();
  const [chargeId, setChargeId] = useState('');
  const [decision, setDecision] = useState('VERIFIED');
  const [inventoryProperty, setInventoryProperty] = useState('');
  const findUnits = useCallback(async (search: string) => {
    if (!inventoryProperty) return [];
    const { units } = await unitsApi.listByProperty(inventoryProperty, { search, limit: 25 });
    return units.map(({ id, reference, name }) => ({ id, label: [reference, name].filter(Boolean).join(' · ') }));
  }, [inventoryProperty]);
  const findBuildings = useCallback(async (search: string) => {
    if (!inventoryProperty) return [];
    const { buildings } = await buildingsApi.list(inventoryProperty, { search, limit: 25 });
    return buildings.map(({ id, reference, name }) => ({ id, label: [reference, name].filter(Boolean).join(' · ') }));
  }, [inventoryProperty]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function list(page = 1, recordedThrough?: string) {
    const response = await apiClient.get<Exceptions>(endpoint + '/exceptions', {
      params: { page, recordedThrough },
    });
    setException(response.data);
  }
  useEffect(() => {
    void list().catch((err: unknown) => setError(explain(err)));
  }, []);
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await job();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }
  async function inspect(id: string) {
    setCharge(undefined);
    const response = await apiClient.get<Charge>(
      endpoint + '/charges/' + encodeURIComponent(id),
    );
    setCharge(response.data);
    setInventoryProperty(response.data.lease.unit.propertyId);
    setChargeId(id);
    setDecision('VERIFIED');
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!charge) return;
    const values = new FormData(event.currentTarget);
    void run(async () => {
      await apiClient.post(
        endpoint + '/charges/' + encodeURIComponent(charge.id) + '/reviews',
        {
          priorReviewId: charge.latestReviewId,
          decision,
          periodStart: charge.periodStart.slice(0, 10),
          periodEnd: charge.periodEnd.slice(0, 10),
          evidenceReference: values.get('evidenceReference'),
          reason: values.get('reason'),
          ...(decision === 'VERIFIED'
            ? {
                propertyId: values.get('propertyId'),
                unitId: values.get('unitId'),
                buildingId: values.get('buildingId') || null,
              }
            : {}),
        },
      );
      await Promise.all([inspect(charge.id), list()]);
      setNotice('Attribution decision recorded.');
    });
  }
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">
        Historical property attribution
      </h1>
      <p>
        Administrator reconciliation. Verify evidence for the full billed period
        before approving a mapping.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => inspect(chargeId));
        }}
      >
        <EntitySelector label="Rent charge" required controlClass={control} preload search={findCharges}
          value={chargeId} selected={charge?.id === chargeId ? { id: chargeId, label: charge.reference } : undefined}
          onChange={setChargeId} />
        <Button type="submit" disabled={busy}>
          Inspect charge
        </Button>
      </form>
      {!exception && !error && (
        <p role="status">Loading attribution exceptions…</p>
      )}
      {exception && (
        <section className="space-y-2 rounded border p-3">
          <h2 className="font-semibold">Unresolved obligations</h2>
          <p>
            {exception.total} obligations · Rent KES {exception.rentOutstanding}{' '}
            · Penalties KES {exception.penaltyOutstanding}
          </p>
          {exception.rows.length === 0 && (
            <p>No unresolved obligations at this cutoff.</p>
          )}
          <ul>
            {exception.rows.map((row) => (
              <li
                className="flex flex-wrap items-center gap-2 border-b p-2"
                key={row.kind + row.reference}
              >
                {row.reference} · {labels[row.status] ?? row.status} · KES{' '}
                {row.signedOutstanding}
                <Button
                  disabled={busy}
                  onClick={() => void run(() => inspect(row.chargeId))}
                >
                  Review {row.reference}
                </Button>
              </li>
            ))}
          </ul>
          {exception.total > exception.limit && (
            <div className="flex gap-2">
              <Button
                disabled={busy || exception.page <= 1}
                onClick={() =>
                  void run(() =>
                    list(exception.page - 1, exception.recordedThrough),
                  )
                }
              >
                Previous
              </Button>
              <Button
                disabled={
                  busy || exception.page * exception.limit >= exception.total
                }
                onClick={() =>
                  void run(() =>
                    list(exception.page + 1, exception.recordedThrough),
                  )
                }
              >
                Next
              </Button>
            </div>
          )}
        </section>
      )}
      {charge && (
        <section className="space-y-2 rounded border p-3">
          <h2 className="font-semibold">{charge.reference}</h2>
          <p>
            Billed period {charge.periodStart.slice(0, 10)} to{' '}
            {charge.periodEnd.slice(0, 10)}
          </p>
          <p>Billed unit {charge.billedUnitId ?? 'Unavailable'}</p>
          <p>
            Current property{' '}
            {charge.billedUnit?.propertyId ?? charge.lease.unit.propertyId} ·
            Current unit {charge.billedUnit?.id ?? charge.lease.unit.id}
          </p>
          {charge.attributionSnapshot && (
            <p>
              Captured property {charge.attributionSnapshot.propertyId} · Unit{' '}
              {charge.attributionSnapshot.unitId} ·{' '}
              {charge.attributionSnapshot.capturedAt}
            </p>
          )}
          <h3 className="font-semibold">Review history</h3>
          {charge.attributionReviews.length === 0 && (
            <p>No reviews recorded.</p>
          )}
          <ul>
            {charge.attributionReviews.map((review) => (
              <li key={review.id}>
                {review.decision} · {review.recordedAt} · {review.actorId} ·{' '}
                {review.evidenceReference} · {review.reason}
              </li>
            ))}
          </ul>
          {hasPermission('finance:attribution_review') && (
            <form
              key={charge.id + String(charge.latestReviewId)}
              className="space-y-2"
              onSubmit={save}
            >
              <label>
                Decision
                <select
                  className={control}
                  value={decision}
                  onChange={(event) => setDecision(event.target.value)}
                >
                  <option value="VERIFIED">Verify historical mapping</option>
                  <option value="DISPUTED">Mark disputed</option>
                </select>
              </label>
              {decision === 'VERIFIED' && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <EntitySelector label="Historical property" name="propertyId" required
                    controlClass={control} preload search={findFinanceProperties} />
                  <EntitySelector label="Current property to find the unit or building" controlClass={control}
                    value={inventoryProperty}
                    selected={inventoryProperty === charge.lease.unit.propertyId ? { id: inventoryProperty, label: 'Current lease property' } : undefined}
                    preload search={findFinanceProperties} onChange={setInventoryProperty} />
                  <p className="text-sm">Verify the historical relationship against the evidence.</p>
                  <EntitySelector key={'unit:' + inventoryProperty} label="Historical unit" name="unitId" required
                    controlClass={control} preload search={findUnits} disabled={!inventoryProperty} />
                  <EntitySelector key={'building:' + inventoryProperty} label="Historical building (optional)" name="buildingId"
                    controlClass={control} preload search={findBuildings} disabled={!inventoryProperty} />
                </div>
              )}
              <label>
                Evidence reference
                <input
                  className={control}
                  name="evidenceReference"
                  required
                  minLength={5}
                  maxLength={200}
                />
              </label>
              <label>
                Review reason
                <textarea
                  className={control}
                  name="reason"
                  required
                  minLength={5}
                  maxLength={500}
                />
              </label>
              <Button type="submit" disabled={busy}>
                Record attribution review
              </Button>
            </form>
          )}
        </section>
      )}
    </section>
  );
}
