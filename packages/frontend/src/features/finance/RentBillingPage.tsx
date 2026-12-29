import { formatEat } from '@/lib/format-eat';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';
import { message } from '@/features/leases/api';
import { useAuth } from '@/features/auth/AuthContext';
import type { Options } from '@/features/portfolio/portfolio-api';

const endpoint = '/finance/billing';
const currentMonth = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
  })
    .formatToParts()
    .filter((part) => part.type === 'year' || part.type === 'month')
    .sort((a, b) => b.type.localeCompare(a.type))
    .map((part) => part.value)
    .join('-');
type Calculation = {
  status: string;
  reason?: string;
  amount?: string;
  monthlyRent?: string;
  billableDays?: number;
  prorationDivisor?: number;
  moveIn?: { depositAmount: string; total: string };
  periodStart?: string;
  periodEnd?: string;
  dueDate?: string;
};
type Preview = {
  fingerprint: string;
  eligible: number;
  alreadyBilled: number;
  skipped: number;
  review: number;
  total: string;
  rows: Array<{
    leaseId: string;
    reference: string;
    tenant: string;
    property: string;
    building: string | null;
    unit: string;
    calculation: Calculation;
  }>;
};
type Run = {
  id: string;
  month: string;
  trigger: string;
  status: string;
  total: string;
  requesterId: string | null;
  createdAt: string;
  completedAt: string | null;
  counts: Record<string, number>;
};
type Item = {
  id: string;
  leaseId: string;
  status: string;
  attempts: number;
  reason?: string;
  processedRequestId?: string | null;
  charge?: { id: string; reference: string };
};
type Page<T> = { rows: T[]; total: number; page: number; limit: number };

function useBillingRead<T>(
  path: string,
  page = 1,
  revision = 0,
  propertyId = '',
) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    if (!path) return;
    let current = true;
    void apiClient
      .get<T>(path, { params: { page, propertyId: propertyId || undefined } })
      .then(
        ({ data }) => {
          if (current) setState({ data });
        },
        (error: unknown) => {
          if (current) setState({ error: message(error) });
        },
      );
    return () => {
      current = false;
    };
  }, [path, page, revision, propertyId]);
  return state;
}

function labels(value?: string) {
  return value?.replace(/_/g, ' ').toLowerCase() ?? '—';
}

export function RentBillingPage({ leaseId }: { leaseId?: string } = {}) {
  const { hasPermission } = useAuth();
  const [month, setMonth] = useState(currentMonth);
  const [propertyId, setProperty] = useState('');
  const [buildingId, setBuilding] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [scopeLeaseIds, setScopeLeaseIds] = useState<string[]>();
  const [excluded, setExcluded] = useState<string[]>([]);
  const [run, setRun] = useState<Run>();
  const [key, setKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = useBillingRead<Options>(
    leaseId ? '' : '/portfolio/options',
    1,
    0,
    propertyId,
  );
  const input = {
    month,
    ...(propertyId ? { propertyId } : {}),
    ...(buildingId ? { buildingId } : {}),
    ...(leaseId
      ? { leaseIds: [leaseId] }
      : scopeLeaseIds
        ? { leaseIds: scopeLeaseIds }
        : {}),
  };
  const reset = () => {
    setPreview(undefined);
    setScopeLeaseIds(undefined);
    setExcluded([]);
    setRun(undefined);
    setConfirmed(false);
    setError('');
  };
  async function requestPreview(leaseIds?: string[]) {
    reset();
    setBusy(true);
    try {
      const response = await apiClient.post<Preview>(endpoint + '/preview', {
        ...input,
        leaseIds: leaseId ? [leaseId] : leaseIds,
      });
      setScopeLeaseIds(leaseIds);
      setPreview(response.data);
      setKey(crypto.randomUUID());
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    if (!preview || !confirmed) return;
    setError('');
    setBusy(true);
    try {
      const path = leaseId
        ? `/leases/${leaseId}/rent-charges/generate`
        : endpoint + '/generate';
      const { data } = await apiClient.post<Run>(
        path,
        { ...input, fingerprint: preview.fingerprint, verifiedTerms: true },
        { headers: { 'Idempotency-Key': key } },
      );
      setRun(data);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  const canGenerate = hasPermission(
    leaseId ? 'finance:billing_generate' : 'finance:billing_bulk_generate',
  );
  if (!hasPermission('finance:billing_preview'))
    return <p role="alert">Billing preview permission is required.</p>;
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">Rent Billing</h1>
      <p>
        Full months use the agreed rent. For partial months, multiply monthly
        rent by occupied calendar days and divide by 30, capped at monthly rent.
      </p>
      {!leaseId && (
        <Link className="underline" to="/finance/billing/runs">
          Billing history
        </Link>
      )}
      {options.error && <p role="alert">{options.error}</p>}
      <fieldset disabled={busy} className="flex flex-wrap gap-4">
        <label>
          Billing month{' '}
          <input
            className="block rounded border p-1"
            type="month"
            value={month}
            max={currentMonth()}
            onChange={(e) => {
              setMonth(e.target.value);
              reset();
            }}
          />
        </label>
        {!leaseId && (
          <>
            <label>
              Property{' '}
              <select
                className="block rounded border p-1"
                value={propertyId}
                onChange={(e) => {
                  setProperty(e.target.value);
                  setBuilding('');
                  reset();
                }}
              >
                <option value="">All properties</option>
                {options.data?.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Building{' '}
              <select
                className="block rounded border p-1"
                value={buildingId}
                onChange={(e) => {
                  setBuilding(e.target.value);
                  reset();
                }}
              >
                <option value="">All buildings</option>
                {options.data?.buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {month < currentMonth() && <p>Historical rent recovery is disabled.</p>}
      </fieldset>
      <Button disabled={busy || !month} onClick={() => void requestPreview()}>
        Preview rent charges
      </Button>
      {busy && <p role="status">Processing billing request…</p>}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <p>
            Eligible {preview.eligible} · Already billed {preview.alreadyBilled}{' '}
            · Skipped {preview.skipped} · Review {preview.review} · Proposed
            rent KES {preview.total}
          </p>
          {!preview.rows.length && <p>No matching leases.</p>}
          {!!preview.rows.length && (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr>
                    {!leaseId && (
                      <th className="p-2" scope="col">
                        Include
                      </th>
                    )}
                    {[
                      'Lease',
                      'Tenant',
                      'Property',
                      'Building',
                      'Unit',
                      'Monthly rent (KES)',
                      'Billable period',
                      'Days',
                      'Due date',
                      'Rent charge (KES)',
                      'Move-in deposit (KES)',
                      'Move-in total (KES)',
                      'Status',
                      'Reason',
                    ].map((column) => (
                      <th key={column} className="p-2" scope="col">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map(({ calculation: calc, ...row }) => (
                    <tr key={row.leaseId} className="border-b">
                      {!leaseId && (
                        <td className="p-2">
                          {calc.status === 'ELIGIBLE' && (
                            <input
                              type="checkbox"
                              aria-label={`Include ${row.reference}`}
                              disabled={busy || !!run}
                              checked={!excluded.includes(row.leaseId)}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setConfirmed(false);
                                setExcluded((values) =>
                                  checked
                                    ? values.filter(
                                        (value) => value !== row.leaseId,
                                      )
                                    : [...values, row.leaseId],
                                );
                              }}
                            />
                          )}
                        </td>
                      )}
                      {[
                        row.reference,
                        row.tenant,
                        row.property,
                        row.building ?? '—',
                        row.unit,
                        calc.monthlyRent ?? '—',
                        calc.periodStart
                          ? `${calc.periodStart} – ${calc.periodEnd ?? ''}`
                          : '—',
                        calc.billableDays ?? '—',
                        calc.dueDate ?? '—',
                        calc.prorationDivisor ? (
                          <>
                            {calc.amount}
                            <span className="block text-sm">
                              {calc.monthlyRent} × {calc.billableDays} ÷{' '}
                              {calc.prorationDivisor}
                            </span>
                          </>
                        ) : (
                          (calc.amount ?? '—')
                        ),
                        calc.moveIn?.depositAmount ?? '—',
                        calc.moveIn?.total ?? '—',
                        calc.status === 'ELIGIBLE' && calc.prorationDivisor
                          ? 'prorated'
                          : labels(calc.status),
                        labels(calc.reason),
                      ].map((value, index) => (
                        <td key={index} className="p-2">
                          {value}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {excluded.length > 0 && (
            <Button
              variant="outline"
              disabled={busy || excluded.length >= preview.eligible}
              onClick={() =>
                void requestPreview(
                  preview.rows
                    .filter(
                      ({ leaseId: row, calculation }) =>
                        calculation.status === 'ELIGIBLE' &&
                        !excluded.includes(row),
                    )
                    .map(({ leaseId: row }) => row),
                )
              }
            >
              Preview selected leases
            </Button>
          )}
          {canGenerate &&
            preview.eligible > 0 &&
            (!run || run.status === 'RUNNING') && (
              <div className="space-y-2">
                <label className="block">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />{' '}
                  I verified the contractual commencement, rent and due terms.
                </label>
                <Button
                  disabled={busy || !confirmed || excluded.length > 0}
                  onClick={() => void generate()}
                >
                  {run ? 'Continue billing run' : 'Generate eligible charges'}
                </Button>
              </div>
            )}
        </>
      )}
      {run && (
        <p role="status">
          {labels(run.status)} · KES {run.total} posted ·{' '}
          <Link className="underline" to={`/finance/billing/runs/${run.id}`}>
            View billing run
          </Link>
        </p>
      )}
    </section>
  );
}

function Pagination({
  data,
  setPage,
}: {
  data: { page: number; total: number; limit: number };
  setPage: (page: number) => void;
}) {
  return (
    <div className="flex gap-2">
      <Button
        variant="outline"
        disabled={data.page <= 1}
        onClick={() => setPage(data.page - 1)}
      >
        Previous
      </Button>
      <Button
        variant="outline"
        disabled={data.page * data.limit >= data.total}
        onClick={() => setPage(data.page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

export function BillingRunsPage() {
  const [page, setPage] = useState(1);
  const { data, error } = useBillingRead<Page<Run>>(endpoint + '/runs', page);
  return (
    <section className="space-y-3">
      <h1 className="text-xl font-semibold">Billing history</h1>
      <Link className="underline" to="/finance/billing">
        Rent Billing
      </Link>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading billing runs…</p>}
      {data?.rows.length === 0 && <p>No billing runs found.</p>}
      <ul className="space-y-2">
        {data?.rows.map((run) => (
          <li key={run.id} className="rounded border p-3">
            <Link className="underline" to={`/finance/billing/runs/${run.id}`}>
              {run.month} · {run.id}
            </Link>
            <RunStatus run={run} />
          </li>
        ))}
      </ul>
      {data && <Pagination data={data} setPage={setPage} />}
    </section>
  );
}

function RunStatus({ run }: { run: Run }) {
  return (
    <p>
      {labels(run.trigger)} · {labels(run.status)} · KES {run.total} posted ·{' '}
      {run.counts['GENERATED'] ?? 0} generated · {run.counts['SKIPPED'] ?? 0}{' '}
      skipped · {run.counts['FAILED'] ?? 0} failed
      <span className="block text-sm">
        {run.requesterId ?? 'Billing scheduler'} · {formatEat(run.createdAt)}{' '}
        {run.completedAt && `– ${formatEat(run.completedAt)}`}
      </span>
    </p>
  );
}

export function BillingRunDetailPage() {
  const { id = '' } = useParams();
  const { hasPermission } = useAuth();
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const path = `${endpoint}/runs/${id}`;
  const run = useBillingRead<Run>(path, 1, revision);
  const items = useBillingRead<Page<Item>>(path + '/items', page, revision);
  async function retry() {
    setBusy(true);
    setFailure('');
    try {
      await apiClient.post(path + '/retry');
      refresh((value) => value + 1);
    } catch (error) {
      setFailure(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3">
      <Link className="underline" to="/finance/billing/runs">
        Billing history
      </Link>
      <h1 className="text-xl font-semibold">Billing run {id}</h1>
      {!run.data && !run.error && <p role="status">Loading billing run…</p>}
      {(failure || run.error || items.error) && (
        <p role="alert">{failure || run.error || items.error}</p>
      )}
      {run.data && (
        <>
          <RunStatus run={run.data} />
          {hasPermission('finance:billing_retry') &&
            run.data.trigger !== 'SCHEDULED' &&
            run.data.status !== 'COMPLETED' && (
              <Button disabled={busy} onClick={() => void retry()}>
                {run.data.status === 'RUNNING'
                  ? 'Continue run'
                  : 'Retry failed items'}
              </Button>
            )}
        </>
      )}
      {items.data?.rows.length === 0 && <p>No items in this run.</p>}
      <ul className="space-y-2">
        {items.data?.rows.map((item) => (
          <li key={item.id} className="rounded border p-3">
            <Link className="underline" to={`/leases/${item.leaseId}`}>
              {item.leaseId}
            </Link>
            <p>
              {labels(item.status)} · {item.attempts} attempts{' '}
              {item.reason && `· ${labels(item.reason)}`}
            </p>
            {item.status === 'FAILED' && item.processedRequestId && (
              <p className="text-sm">Request ID {item.processedRequestId}</p>
            )}
            {item.charge && (
              <Link
                className="underline"
                to={`/finance?rentCharge=${item.charge.id}`}
              >
                {item.charge.reference}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {items.data && <Pagination data={items.data} setPage={setPage} />}
    </section>
  );
}

export function LeaseRentCharges({ leaseId }: { leaseId: string }) {
  const { data, error } = useBillingRead<
    Page<{
      id: string;
      reference: string;
      periodStart: string;
      periodEnd: string;
      dueDate: string;
      amount: string;
      adjusted: string;
      allocated: string;
      outstanding: string;
      settlement?: string;
    }>
  >(`/finance/rent-charges?leaseId=${encodeURIComponent(leaseId)}`);
  return (
    <section>
      <h3 className="font-semibold">Posted rent charges</h3>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading rent charges…</p>}
      {data?.rows.length === 0 && <p>No rent charges posted.</p>}
      <ul>
        {data?.rows.map((row) => (
          <li key={row.id} className="border-b py-2">
            <Link className="underline" to={`/finance?rentCharge=${row.id}`}>
              {row.reference}
            </Link>{' '}
            · {row.periodStart} – {row.periodEnd} · Due {row.dueDate}
            <p>
              KES {row.amount} original · {row.adjusted} adjusted ·{' '}
              {row.allocated} allocated · {row.outstanding} outstanding
              {row.settlement && ` · ${labels(row.settlement)}`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
