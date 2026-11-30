import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import type { Options } from '@/features/portfolio/portfolio-api';

const endpoint = '/finance/arrears';
const known = 'AS_KNOWN_AT_TIME';
const restated = 'RESTATED_AS_OF_RECORDED_THROUGH';
const field = 'block w-full rounded border px-2 py-1';
const bucketNames: Record<string, string> = {
  NOT_YET_DUE: 'Not yet due',
  DAYS_1_30: '1–30 days',
  DAYS_31_60: '31–60 days',
  DAYS_61_90: '61–90 days',
  DAYS_91_PLUS: '91+ days',
};
const views = [
  'charges',
  'property',
  'building',
  'unit',
  'tenant',
  'lease',
  'integrity',
] as const;
type View = (typeof views)[number];
type Summary = {
  businessDate: string;
  recordedThrough: string;
  mode: string;
  rawOutstanding: string;
  validOutstanding: string;
  validOverdue: string;
  notYetDue: string;
  excludedOutstanding: string;
  penaltyOutstanding: string;
  originalRent: string;
  adjustedRent: string;
  allocatedRent: string;
  chargeCount: number;
  excludedCount: number;
  overdueChargeCount: number;
  tenantsInArrears: number;
  leasesInArrears: number;
  leaseUnitFallbackCount: number;
  unallocated: string | null;
  ageing: Record<string, string>;
};
type Row = Record<string, unknown>;
type Result = { rows: Row[]; total: number; page: number; limit: number };
type Params = Record<string, string | number | undefined>;
type CutoffForm = {
  mode: string;
  businessDate: string;
  recordedThrough: string;
};
const defaultCutoff = { mode: known, businessDate: '', recordedThrough: '' };
const modeName = (value: string) =>
  value === known ? 'As known at the time' : 'Restated at recorded cutoff';
const errorText = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'The arrears request failed.')
    : 'The arrears request failed.';
const display = (value: unknown) =>
  Array.isArray(value)
    ? value.join(', ')
    : typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : '—';
const cutoffParams = (form: CutoffForm) => ({
  mode: form.mode,
  businessDate: form.businessDate || undefined,
  recordedThrough: form.recordedThrough
    ? form.recordedThrough + ':00+03:00'
    : undefined,
});

function CutoffFields({
  value,
  setValue,
}: {
  value: CutoffForm;
  setValue: (value: CutoffForm) => void;
}) {
  return (
    <>
      <label>
        Reporting mode{' '}
        <select
          className={field}
          value={value.mode}
          onChange={(e) => setValue({ ...value, mode: e.target.value })}
        >
          <option value={known}>{modeName(known)}</option>
          <option value={restated}>{modeName(restated)}</option>
        </select>
      </label>
      <label>
        Business date (Nairobi){' '}
        <input
          className={field}
          type="date"
          value={value.businessDate}
          onChange={(e) => setValue({ ...value, businessDate: e.target.value })}
        />
      </label>
      <label>
        Recorded through (Nairobi input){' '}
        <input
          className={field}
          type="datetime-local"
          required={value.mode === restated}
          value={value.recordedThrough}
          onChange={(e) =>
            setValue({ ...value, recordedThrough: e.target.value })
          }
        />
      </label>
    </>
  );
}

function Balances({ summary }: { summary: Summary }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">
        Balances on {summary.businessDate}
      </h2>
      <p>
        {modeName(summary.mode)} · Recorded through {summary.recordedThrough}{' '}
        UTC
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Valid outstanding', summary.validOutstanding],
          ['Valid overdue principal', summary.validOverdue],
          ['Valid not yet due', summary.notYetDue],
          ['Raw ledger outstanding', summary.rawOutstanding],
          ['Excluded anomalies (signed)', summary.excludedOutstanding],
          ['Penalty balance', summary.penaltyOutstanding],
          ['Original posted rent', summary.originalRent],
          ['Adjusted rent', summary.adjustedRent],
          ['Net allocated rent', summary.allocatedRent],
          ...(summary.unallocated != null
            ? [['Organisation unallocated receipts', summary.unallocated]]
            : []),
        ].map(([label, value]) => (
          <div className="rounded border p-3" key={label}>
            <dt>{label}</dt>
            <dd className="font-semibold">KES {value}</dd>
          </div>
        ))}
      </dl>
      {summary.excludedCount > 0 && (
        <p role="status">
          {summary.excludedCount} invalid charges are excluded from valid
          totals. Raw ledger outstanding includes them.
        </p>
      )}
      <p>
        {summary.tenantsInArrears} tenants · {summary.leasesInArrears} leases ·{' '}
        {summary.overdueChargeCount} rent charges in arrears
      </p>
      <p className="text-sm">
        Property and building labels use current unit associations.{' '}
        {summary.leaseUnitFallbackCount} charges use the lease unit as a
        fallback.
      </p>
      <dl
        aria-label="Rent ageing"
        className="grid grid-cols-2 gap-2 md:grid-cols-5"
      >
        {Object.entries(bucketNames).map(([key, label]) => (
          <div className="rounded border p-2" key={key}>
            <dt>{label}</dt>
            <dd>KES {summary.ageing[key] ?? '0.00'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const columns: Record<
  'charges' | 'integrity' | 'group',
  Array<[string, string]>
> = {
  charges: [
    ['reference', 'Rent charge'],
    ['tenantName', 'Tenant'],
    ['property', 'Property'],
    ['unitReference', 'Unit'],
    ['leaseReference', 'Lease'],
    ['dueDate', 'Due date'],
    ['daysOverdue', 'Days overdue'],
    ['original', 'Original KES'],
    ['adjustment', 'Adjustments KES'],
    ['allocated', 'Allocated KES'],
    ['outstanding', 'Outstanding KES'],
    ['bucket', 'Ageing'],
    ['issues', 'Integrity flags'],
  ],
  integrity: [
    ['kind', 'Record type'],
    ['reference', 'Reference'],
    ['signedAmount', 'Signed amount KES'],
    ['issues', 'Reason'],
  ],
  group: [
    ['label', 'Group'],
    ['validOutstanding', 'Valid outstanding KES'],
    ['validOverdue', 'Overdue KES'],
    ['notYetDue', 'Not yet due KES'],
    ['excludedOutstanding', 'Excluded KES'],
    ['rawOutstanding', 'Raw KES'],
    ['overdueChargeCount', 'Overdue charges'],
  ],
};

export function ArrearsPage() {
  const { hasPermission } = useAuth();
  const [searchParams] = useSearchParams();
  const canRead = hasPermission('finance:arrears_read');
  const canReconcile = hasPermission('finance:arrears_integrity_read');
  const canExport = hasPermission('finance:arrears_export');
  const [form, setForm] = useState(() => ({
    ...defaultCutoff,
    propertyId: '',
    buildingId: '',
    unitId: '',
    tenantId: searchParams.get('tenantId') ?? '',
    leaseId: searchParams.get('leaseId') ?? '',
    bucket: '',
    search: '',
    sort: 'due',
  }));
  const [requested, setRequested] = useState(form);
  const [summary, setSummary] = useState<Summary>();
  const [view, setView] = useState<View>('charges');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Result>();
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const params = (selected: typeof form): Params => {
    const { mode, businessDate, recordedThrough, ...filters } = selected;
    return {
      ...Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value),
      ),
      ...cutoffParams({ mode, businessDate, recordedThrough }),
    };
  };
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void apiClient
      .get<Options>('/portfolio/options', {
        params: { propertyId: form.propertyId || undefined },
      })
      .then(
        ({ data }) => {
          if (active) setOptions(data);
        },
        () => {
          if (active) setOptions(undefined);
        },
      );
    return () => {
      active = false;
    };
  }, [canRead, form.propertyId]);
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void apiClient
      .get<Summary>(endpoint + '/summary', { params: params(requested) })
      .then(
        ({ data }) => {
          if (active) setSummary(data);
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [canRead, requested]);
  useEffect(() => {
    if (!canRead || !summary || (view === 'integrity' && !canReconcile)) return;
    let active = true;
    setBusy(true);
    setError('');
    const path =
      view === 'charges'
        ? endpoint
        : endpoint + (view === 'integrity' ? '/integrity' : '/groups');
    void apiClient
      .get<Result>(path, {
        params: {
          ...params(requested),
          mode: summary.mode,
          businessDate: summary.businessDate,
          recordedThrough: summary.recordedThrough,
          page,
          ...(view !== 'integrity' && view !== 'charges' ? { by: view } : {}),
        },
      })
      .then(
        ({ data }) => {
          if (active) setData(data);
        },
        (failure: unknown) => {
          if (active) {
            setData(undefined);
            setError(errorText(failure));
          }
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [canRead, canReconcile, requested, summary, view, page]);

  async function download() {
    if (!summary) return;
    setExporting(true);
    setError('');
    try {
      const { data } = await apiClient.get<Blob>(endpoint + '/export', {
        responseType: 'blob',
        params: {
          ...params(requested),
          mode: summary.mode,
          businessDate: summary.businessDate,
          recordedThrough: summary.recordedThrough,
          kind: view === 'integrity' || view === 'charges' ? view : 'groups',
          ...(view === 'integrity' || view === 'charges' ? {} : { by: view }),
        },
      });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `arrears-${summary.businessDate}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setExporting(false);
    }
  }
  if (!canRead)
    return (
      <p role="alert">Arrears reporting requires administrator permission.</p>
    );
  const set = (key: keyof typeof form, value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  const table =
    columns[view === 'charges' || view === 'integrity' ? view : 'group'];
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">
        Arrears and outstanding balances
      </h1>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSummary(undefined);
          setData(undefined);
          setError('');
          setPage(1);
          setRequested({ ...form });
        }}
      >
        <CutoffFields
          value={form}
          setValue={(value) =>
            setForm((previous) => ({ ...previous, ...value }))
          }
        />
        <label>
          Property{' '}
          <select
            className={field}
            value={form.propertyId}
            onChange={(e) =>
              setForm({ ...form, propertyId: e.target.value, buildingId: '' })
            }
          >
            <option value="">All properties</option>
            {options?.properties.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Building{' '}
          <select
            className={field}
            value={form.buildingId}
            onChange={(e) => set('buildingId', e.target.value)}
          >
            <option value="">All buildings</option>
            {options?.buildings.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Search tenant, lease or charge{' '}
          <input
            className={field}
            maxLength={80}
            value={form.search}
            onChange={(e) => set('search', e.target.value)}
          />
        </label>
        <label>
          Ageing{' '}
          <select
            className={field}
            value={form.bucket}
            onChange={(e) => set('bucket', e.target.value)}
          >
            <option value="">All ages</option>
            {Object.entries(bucketNames).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort charges{' '}
          <select
            className={field}
            value={form.sort}
            onChange={(e) => set('sort', e.target.value)}
          >
            <option value="due">Due date</option>
            <option value="balance">Largest balance</option>
          </select>
        </label>
        {(form.tenantId || form.leaseId || form.unitId) && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setForm({ ...form, tenantId: '', leaseId: '', unitId: '' })
            }
          >
            Clear account filter
          </Button>
        )}
        <Button type="submit">Apply filters</Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!summary && !error && <p role="status">Loading financial balances…</p>}
      {summary && <Balances summary={summary} />}
      {summary && (
        <CurrentWatchlist
          canExport={canExport}
          params={{
            ...params(requested),
            businessDate: summary.businessDate,
            recordedThrough: summary.recordedThrough,
          }}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {views
          .filter((item) => item !== 'integrity' || canReconcile)
          .map((item) => (
            <Button
              key={item}
              variant={item === view ? 'primary' : 'outline'}
              aria-pressed={item === view}
              onClick={() => {
                if (item !== view) {
                  setData(undefined);
                  setPage(1);
                  setView(item);
                }
              }}
            >
              {item === 'integrity'
                ? 'Reconciliation'
                : item === 'charges'
                  ? 'Charge register'
                  : item.charAt(0).toUpperCase() + item.slice(1)}
            </Button>
          ))}
        {canExport && (
          <Button
            variant="outline"
            disabled={!summary || exporting}
            onClick={() => void download()}
          >
            {view === 'integrity'
              ? 'Export reconciliation CSV'
              : view === 'charges'
                ? 'Export charge CSV'
                : 'Export grouped CSV'}
          </Button>
        )}
      </div>
      {busy && <p role="status">Loading report rows…</p>}
      {data?.rows.length === 0 && <p>No matching records.</p>}
      {!!data?.rows.length && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                {table.map(([key, label]) => (
                  <th className="p-2" scope="col" key={key}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => (
                <tr
                  className="border-b"
                  key={display(row['id'] ?? row['groupId']) + index}
                >
                  {table.map(([key]) => (
                    <td className="p-2" key={key}>
                      {key === 'bucket' ? (
                        bucketNames[display(row[key])]
                      ) : key === 'label' &&
                        ['tenant', 'lease', 'unit'].includes(view) &&
                        typeof row['groupId'] === 'string' ? (
                        <button
                          className="underline"
                          onClick={() => {
                            const filter =
                              view === 'tenant'
                                ? 'tenantId'
                                : view === 'lease'
                                  ? 'leaseId'
                                  : 'unitId';
                            const next = {
                              ...requested,
                              [filter]: String(row['groupId']),
                            };
                            setForm(next);
                            setSummary(undefined);
                            setData(undefined);
                            setPage(1);
                            setView('charges');
                            setRequested(next);
                          }}
                        >
                          {display(row[key])}
                        </button>
                      ) : (
                        display(row[key])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            disabled={busy || page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span>
            Page {page} · {data.total} records
          </span>
          <Button
            variant="outline"
            disabled={busy || page * data.limit >= data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

export function ScopedArrearsSummary({
  path,
  tenantId,
}: {
  path: string;
  tenantId?: string;
}) {
  const { hasPermission } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [cutoff, setCutoff] = useState(defaultCutoff);
  const [requested, setRequested] = useState(defaultCutoff);
  const [summary, setSummary] = useState<Summary>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void apiClient.get<Summary>(path, { params: cutoffParams(requested) }).then(
      ({ data }) => {
        if (active) setSummary(data);
      },
      (failure: unknown) => {
        if (active) setError(errorText(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, path, requested]);
  function apply(event: FormEvent) {
    event.preventDefault();
    setSummary(undefined);
    setError('');
    setRequested({ ...cutoff });
  }
  if (!enabled)
    return (
      <Button variant="outline" onClick={() => setEnabled(true)}>
        View arrears and ageing
      </Button>
    );
  return (
    <section className="space-y-3">
      <form className="flex flex-wrap items-end gap-3" onSubmit={apply}>
        <CutoffFields value={cutoff} setValue={setCutoff} />
        <Button type="submit">Apply historical cutoff</Button>
      </form>
      {!summary && !error && <p role="status">Loading arrears…</p>}
      {error && <p role="alert">{error}</p>}
      {summary && <Balances summary={summary} />}
      <PerformanceHistory
        path={path.replace(
          /financial-summary(?:\/arrears)?$/,
          'payment-performance',
        )}
        params={cutoffParams(requested)}
      />
      {tenantId && hasPermission('finance:arrears_read') && (
        <Link
          className="underline"
          to={`/finance/arrears?tenantId=${encodeURIComponent(tenantId)}`}
        >
          View this tenant’s charge register
        </Link>
      )}
    </section>
  );
}

function PerformanceHistory({
  path,
  params,
}: {
  path: string;
  params: Params;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<
    Result & {
      lateMonths: number;
      settledMonths: number;
      longestDelay: number;
      repeatedLateSettlement: boolean;
      policyVersion: string;
      disputeStatus?: string;
    }
  >();
  const [error, setError] = useState('');
  const encodedParams = JSON.stringify(params);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiClient
      .get<NonNullable<typeof result>>(path, {
        params: { ...(JSON.parse(encodedParams) as Params), page },
      })
      .then(
        ({ data }) => {
          if (active) {
            setResult(data);
            setError('');
          }
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [open, path, encodedParams, page]);
  return (
    <section className="space-y-2">
      <Button variant="outline" onClick={() => setOpen(!open)}>
        {open ? 'Hide payment performance' : 'View payment performance'}
      </Button>
      {open && (
        <>
          <h3 className="text-lg font-semibold">
            Historical payment performance
          </h3>
          <p>
            Late settlement measures when the ledger reached zero. It does not
            establish when the tenant transferred funds.
          </p>
          {error && <p role="alert">{error}</p>}
          {!result && !error && <p role="status">Loading payment history…</p>}
          {result && (
            <>
              <p>
                {result.lateMonths} late-settled months · {result.settledMonths}{' '}
                completed and settled months evaluated · {result.longestDelay}{' '}
                days longest settlement delay
              </p>
              <DisputeStatus status={result.disputeStatus} />
              <p>
                {result.repeatedLateSettlement
                  ? 'Repeated late settlement'
                  : 'Repeated late settlement threshold not met'}{' '}
                · {result.policyVersion}
              </p>
              {result.rows.length ? (
                <ul className="space-y-2">
                  {result.rows.map((row) => (
                    <li key={display(row['id'])} className="rounded border p-3">
                      <p>
                        {display(row['reference'])} ·{' '}
                        {display(row['periodStart'])} –{' '}
                        {display(row['periodEnd'])} · Due{' '}
                        {display(row['dueDate'])}
                      </p>
                      <p>
                        KES {display(row['original'])} original ·{' '}
                        {display(row['adjusted'])} adjusted ·{' '}
                        {display(row['allocated'])} allocated ·{' '}
                        {display(row['outstanding'])} outstanding
                      </p>
                      <p>
                        Fully settled {display(row['fullySettledOn'])} · Days
                        after due {display(row['settlementDaysAfterDue'])} ·{' '}
                        {display(row['evidenceStatus'])}
                      </p>
                      <DisputeStatus status={row['disputeStatus']} />
                      <p>
                        External transaction{' '}
                        {display(row['earliestExternalTransactionAt'])} ·
                        Receipt recognition{' '}
                        {display(row['latestReceiptRecognitionAt'])} ·
                        Allocation recorded{' '}
                        {display(row['latestAllocationRecordedAt'])}
                      </p>
                      {row['correctionVisible'] === true && (
                        <p>Includes a visible ledger correction.</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No posted rent charges in this history.</p>
              )}
              <Button
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous history
              </Button>{' '}
              <Button
                variant="outline"
                disabled={page * result.limit >= result.total}
                onClick={() => setPage(page + 1)}
              >
                Next history
              </Button>
            </>
          )}
        </>
      )}
    </section>
  );
}

function DisputeStatus({ status }: { status: unknown }) {
  if (status === 'UNDER_REVIEW') return <p>Payment dispute under review</p>;
  if (status === 'RESOLVED') return <p>Payment dispute resolved</p>;
  return null;
}

function CurrentWatchlist({ params, canExport }: { params: Params; canExport: boolean }) {
  const [open, setOpen] = useState(false);
  const [standing, setStanding] = useState('');
  const [repeated, setRepeated] = useState('');
  const [disputeStatus, setDisputeStatus] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const encodedParams = JSON.stringify(params);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiClient
      .get<Result>(endpoint + '/watchlist', {
        params: {
          ...(JSON.parse(encodedParams) as Params),
          standing: standing || undefined,
          repeated: repeated || undefined,
          disputeStatus: disputeStatus || undefined,
          page,
        },
      })
      .then(
        ({ data }) => {
          if (active) {
            setResult(data);
            setError('');
          }
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [open, encodedParams, standing, repeated, disputeStatus, page]);
  async function downloadWatchlist() {
    try {
      const { data } = await apiClient.get<Blob>(endpoint + '/export', {
        responseType: 'blob',
        params: {
          ...params,
          kind: 'watchlist',
          standing: standing || undefined,
          repeated: repeated || undefined,
          disputeStatus: disputeStatus || undefined,
        },
      });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'arrears-watchlist.csv';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(errorText(failure));
    }
  }
  return (
    <section className="space-y-2">
      <Button variant="outline" onClick={() => setOpen(!open)}>
        {open ? 'Hide current watchlist' : 'View current watchlist'}
      </Button>
      {open && (
        <>
          <h2 className="text-lg font-semibold">Current arrears watchlist</h2>
          <label>
            Current standing{' '}
            <select
              className={field}
              value={standing}
              onChange={(e) => {
                setStanding(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All accounts</option>
              <option value="GOOD_STANDING">Good standing</option>
              <option value="CURRENTLY_OVERDUE">Currently overdue</option>
              <option value="PERSISTENT_ARREARS">Persistent arrears</option>
              <option value="UNDER_REVIEW">Ledger anomalies under review</option>
            </select>
          </label>
          <label>
            Repeated late settlement{' '}
            <select
              className={field}
              value={repeated}
              onChange={(event) => {
                setRepeated(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All accounts</option>
              <option value="true">Repeated late settlement</option>
              <option value="false">Below repeat threshold</option>
            </select>
          </label>
          <label>
            Dispute status{' '}
            <select className={field} value={disputeStatus} onChange={(event) => {
              setDisputeStatus(event.target.value);
              setPage(1);
            }}>
              <option value="">All disputes</option>
              <option value="UNDER_REVIEW">Under review</option>
              <option value="RESOLVED">Resolved</option>
              <option value="NONE">No recorded dispute</option>
            </select>
          </label>
          {canExport && (
            <Button variant="outline" onClick={() => void downloadWatchlist()}>
              Export watchlist CSV
            </Button>
          )}
          {error && <p role="alert">{error}</p>}
          {!result && !error && <p role="status">Loading watchlist…</p>}
          {result?.rows.length === 0 && <p>No accounts match.</p>}
          <ul>
            {result?.rows.map((row) => (
              <li key={display(row['tenantId'])} className="border-b py-2">
                <Link
                  className="underline"
                  to={'/tenants/' + display(row['tenantId'])}
                >
                  {display(row['tenantReference'])} ·{' '}
                  {display(row['tenantName'])}
                </Link>
                <p>
                  {display(row['standing']).replace(/_/g, ' ').toLowerCase()} ·
                  KES {display(row['validOverdue'])} overdue ·{' '}
                  {display(row['maximumOverdueDays'])} days maximum ·{' '}
                  {display(row['lateMonths'])} late-settled months
                  {row['repeatedLateSettlement'] === true && ' · Repeated late settlement'}
                </p>
                <DisputeStatus status={row['disputeStatus']} />
                <p>
                  KES {display(row['validOutstanding'])} outstanding ·{' '}
                  Properties {display(row['properties'])} · Units {display(row['units'])} ·{' '}
                  Leases {display(row['leases'])}
                </p>
              </li>
            ))}
          </ul>
          {result && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous accounts
              </Button>
              <Button
                variant="outline"
                disabled={page * result.limit >= result.total}
                onClick={() => setPage(page + 1)}
              >
                Next accounts
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
