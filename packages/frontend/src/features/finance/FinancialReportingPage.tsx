import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
type Options = {
  buildings: Array<{ id: string; name: string }>;
  units: Array<{ id: string; reference: string; buildingId: string | null }>;
};

const known = 'AS_KNOWN_AT_TIME';
const restated = 'RESTATED_AS_OF_RECORDED_THROUGH';
const endpoint = '/finance/statements/properties';
const field = 'block w-full rounded border px-2 py-1';
const labels: Record<string, string> = {
  postedRent: 'Original posted rent',
  netRentAdjustments: 'Net rent adjustments',
  adjustedRent: 'Adjusted rent obligations',
  grossConfirmedReceipts: 'Gross confirmed receipts',
  netConfirmedReceipts: 'Net confirmed receipts',
  netRentAllocations: 'Net rent allocated',
  netPenaltyAllocations: 'Net penalty allocated',
  unallocatedFunds: 'Unallocated confirmed funds',
  outstandingRent: 'Outstanding rent principal',
  overdueRent: 'Signed overdue rent principal',
  validOverdueRent: 'Valid overdue rent principal',
  excludedRentOutstanding:
    'Signed rent outstanding excluded by arrears integrity rules',
  excludedOverdueRent:
    'Signed overdue rent excluded by arrears integrity rules',
  exceptionUnallocatedFunds:
    'Signed unallocated amount on payments with exceptions',
  recognisedReplacementReceipts: 'Net receipts from replacement payments',
  postedPenalties: 'Posted penalties',
  outstandingPenalties: 'Outstanding penalty balance',
  grossDebits: 'Gross debit adjustments',
  grossCredits: 'Gross credit adjustments',
  allocationReversals: 'Allocation reversals',
  paymentReversals: 'Payment reversals',
  excludedSignedOutstanding: 'Signed outstanding affected by exceptions',
  opening: 'Opening balance',
  closing: 'Closing balance',
  charges: 'Posted charges',
  debits: 'Debits',
  credits: 'Credits (signed)',
  netAdjustments: 'Net adjustments',
  grossAllocations: 'Gross allocations',
  netAllocations: 'Net allocations',
  lateRecordedImpact: 'Prior-period movements first visible in this period',
};
const warningLabels: Record<string, string> = {
  VERIFIED_POSTING_SNAPSHOT: 'Immutable posting attribution',
  VERIFIED_REVIEW: 'Reviewed historical attribution',
  LEASE_UNIT_FALLBACK: 'Billed unit missing. Lease unit used.',
  BILLED_UNIT_MISMATCH: 'Billed unit differs from lease unit.',
  CURRENT_PROPERTY_ASSOCIATION:
    'Property attribution uses the current unit association.',
  INCONSISTENT_ATTRIBUTION: 'Property or building attribution requires review.',
  FINANCIAL_INTEGRITY_EXCEPTION: 'An obligation has an inconsistent balance.',
};

type Filters = {
  attributionMode: string;
  startDate: string;
  endDate: string;
  mode: string;
  recordedThrough: string;
  propertyId: string;
  buildingId: string;
  unitId: string;
};
type Dashboard = {
  attribution?: { mode: string; recordedThrough: string };
  amounts: Record<string, string>;
  integrityCount: number;
  businessDate: string;
  recordedThrough: string;
};
type Statement = {
  attribution?: { mode: string; recordedThrough: string };
  property: { name: string; reference: string };
  opening: { businessDate: string; recordedThrough: string };
  closing: { businessDate: string; recordedThrough: string };
  generatedAt: string;
  totals: Array<{ kind: string } & Record<string, string>>;
  warnings: Array<{ code: string; count: number; signedOutstanding: string }>;
  rows: Array<{
    id: string;
    type: string;
    kind: string;
    reference: string;
    effectiveDate: string;
    recordedAt: string;
    impact: string;
    lateRecorded: boolean;
  }>;
  page: number;
  limit: number;
  total: number;
};
function financialYearStart(date: string) {
  return Number(date.slice(0, 4)) - (date.slice(5, 7) < '07' ? 1 : 0);
}

function initial(): Filters {
  const endDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return {
    startDate: endDate.slice(0, 7) + '-01',
    endDate,
    mode: known,
    attributionMode: 'CURRENT_ASSOCIATION',
    recordedThrough: '',
    propertyId: '',
    buildingId: '',
    unitId: '',
  };
}
function MoneyList({ amounts }: { amounts: Record<string, string> }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(amounts).map(([key, value]) => (
        <div className="rounded border p-3" key={key}>
          <dt>{labels[key] ?? key}</dt>
          <dd className="font-semibold">KES {value}</dd>
        </div>
      ))}
    </dl>
  );
}
function failure(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ??
        'Could not load financial reporting.')
    : 'Could not load financial reporting.';
}

export function FinancialReportingPage({
  statement = false,
}: {
  statement?: boolean;
}) {
  const { hasPermission } = useAuth();
  const [filters, setFilters] = useState(initial);
  const [reportYear, setReportYear] = useState('');
  const today = initial().endDate;
  const currentYear = financialYearStart(today);
  const [submitted, setSubmitted] = useState<{
    filters: Filters;
    page: number;
    cutoff?: string;
  } | null>(() => (statement ? null : { filters: initial(), page: 1 }));
  const [options, setOptions] = useState<Options>();
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [result, setResult] = useState<Statement>();
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [propertySearch, setPropertySearch] = useState('');
  const [properties, setProperties] = useState<
    Array<{ id: string; name: string; reference: string }>
  >([]);
  useEffect(() => {
    const controller = new AbortController();
    const request = statement
      ? apiClient
          .get<{ rows: typeof properties }>(endpoint, {
            params: { limit: 100, search: propertySearch || undefined },
            signal: controller.signal,
          })
          .then(({ data }) => setProperties(data.rows))
      : apiClient
          .get<{ properties: typeof properties }>(
            '/finance/reporting/options',
            {
              params: { search: propertySearch || undefined },
              signal: controller.signal,
            },
          )
          .then(({ data }) => {
            setProperties(data.properties);
          });
    void request.catch(() => {
      if (!controller.signal.aborted)
        setOptionsError('Property options are unavailable.');
    });
    return () => controller.abort();
  }, [propertySearch, statement]);
  useEffect(() => {
    setOptions(undefined);
    if (!filters.propertyId) return;
    const controller = new AbortController();
    void apiClient
      .get<Options>('/finance/reporting/options', {
        params: { propertyId: filters.propertyId },
        signal: controller.signal,
      })
      .then(({ data }) => setOptions(data))
      .catch(() => {
        if (!controller.signal.aborted)
          setOptionsError('Building and unit options are unavailable.');
      });
    return () => controller.abort();
  }, [filters.propertyId]);
  function params(selection: Filters, page: number, cutoff?: string) {
    return {
      ...selection,
      propertyId: statement ? undefined : selection.propertyId || undefined,
      buildingId: selection.buildingId || undefined,
      unitId: selection.unitId || undefined,
      startDate: statement ? selection.startDate : undefined,
      recordedThrough:
        cutoff ??
        (selection.recordedThrough
          ? selection.recordedThrough + ':00+03:00'
          : undefined),
      page,
    };
  }
  useEffect(() => {
    if (!submitted) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query = params(submitted.filters, submitted.page, submitted.cutoff);
    const request = statement
      ? apiClient
          .get<Statement>(
            endpoint +
              '/' +
              encodeURIComponent(submitted.filters.propertyId) +
              '/lines',
            { params: query, signal: controller.signal },
          )
          .then(({ data }) => setResult(data))
      : apiClient
          .get<Dashboard>('/finance/dashboard', {
            params: query,
            signal: controller.signal,
          })
          .then(({ data }) => setDashboard(data));
    void request
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(failure(reason));
          setResult(undefined);
          setDashboard(undefined);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [submitted, statement]);
  function chooseYear(value: string) {
    setReportYear(value);
    if (!value) return;
    const year = Number(value);
    setFilters((current) => ({
      ...current,
      startDate: year + '-07-01',
      endDate: year === currentYear ? today : (year + 1) + '-06-30',
    }));
  }

  function update(key: keyof Filters, value: string) {
    if (key === 'startDate' || key === 'endDate') setReportYear('');
    setFilters((current) => ({
      ...current,
      [key]: value,
      ...(key === 'propertyId'
        ? { buildingId: '', unitId: '' }
        : key === 'buildingId'
          ? { unitId: '' }
          : {}),
    }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted({ filters: { ...filters }, page: 1 });
  }
  async function download() {
    if (!submitted || !result) return;
    setExporting(true);
    setError('');
    try {
      const response = await apiClient.get<Blob>(
        endpoint +
          '/' +
          encodeURIComponent(submitted.filters.propertyId) +
          '/export',
        {
          params: params(submitted.filters, 1, result.closing.recordedThrough),
          responseType: 'blob',
        },
      );
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        'property-statement-' + submitted.filters.endDate + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (reason) {
      setError(failure(reason));
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">
        {statement ? 'Internal property statements' : 'Financial dashboard'}
      </h1>
      <nav className="flex flex-wrap gap-4">
        <Link className="underline" to="/finance">
          Financial ledger
        </Link>
        {statement && hasPermission('finance:dashboard_read') && (
          <Link className="underline" to="/finance/dashboard">
            Financial dashboard
          </Link>
        )}
        {!statement && hasPermission('finance:statement_read') && (
          <Link className="underline" to="/finance/statements">
            Property statements
          </Link>
        )}
        {hasPermission('finance:arrears_read') && (
          <Link className="underline" to="/finance/arrears">
            Arrears and balances
          </Link>
        )}
        {hasPermission('finance:attribution_read') && (
          <Link className="underline" to="/finance/attribution">
            Attribution reconciliation
          </Link>
        )}
        {hasPermission('finance:former_owner_inspect') && (
          <Link className="underline" to="/finance/former-owner-disclosures">
            Former-owner disclosures
          </Link>
        )}
      </nav>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={submit}
      >
        <label>
          Find property
          <input
            className={field}
            value={propertySearch}
            onChange={(event) => setPropertySearch(event.target.value)}
          />
        </label>
        <label>
          Property
          <select
            className={field}
            value={filters.propertyId}
            required={statement}
            onChange={(event) => update('propertyId', event.target.value)}
          >
            <option value="">
              {statement ? 'Select property' : 'All properties'}
            </option>
            {properties.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Building
          <select
            className={field}
            value={filters.buildingId}
            disabled={!filters.propertyId}
            onChange={(event) => update('buildingId', event.target.value)}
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
          Unit
          <select
            className={field}
            value={filters.unitId}
            disabled={!filters.propertyId}
            onChange={(event) => update('unitId', event.target.value)}
          >
            <option value="">All units</option>
            {options?.units
              .filter(
                (option) =>
                  !filters.buildingId ||
                  option.buildingId === filters.buildingId,
              )
              .map((option) => (
                <option key={option.id} value={option.id}>
                  {option.reference}
                </option>
              ))}
          </select>
        </label>
        <label>
          Financial year (July–June)
          <select className={field} value={reportYear} onChange={(event) => chooseYear(event.target.value)}>
            <option value="">Custom dates</option>
            {Array.from({ length: 10 }, (_, index) => currentYear - index).map((year) => (
              <option key={year} value={year}>
                FY {year}/{String(year + 1).slice(-2)}{year === currentYear ? ' · to date' : ''}
              </option>
            ))}
          </select>
        </label>
        {statement && (
          <label>
            Start date
            <input
              type="date"
              className={field}
              value={filters.startDate}
              required
              onChange={(event) => update('startDate', event.target.value)}
            />
          </label>
        )}
        <label>
          {statement ? 'End date' : 'Balance as of'}
          <input
            type="date"
            required
            className={field}
            value={filters.endDate}
            onChange={(event) => update('endDate', event.target.value)}
          />
        </label>
        <label>
          Property attribution
          <select
            className={field}
            value={filters.attributionMode}
            onChange={(event) => update('attributionMode', event.target.value)}
          >
            <option value="CURRENT_ASSOCIATION">Current association</option>
            <option value="VERIFIED_HISTORICAL">Verified historical</option>
          </select>
        </label>
        <label>
          Historical mode
          <select
            className={field}
            value={filters.mode}
            onChange={(event) => {
              setFilters((current) => ({
                ...current,
                mode: event.target.value,
                recordedThrough: '',
              }));
            }}
          >
            <option value={known}>As known at the time</option>
            <option value={restated}>Restated</option>
          </select>
        </label>
        {filters.mode === restated && (
          <label>
            Recorded through (Nairobi time)
            <input
              type="datetime-local"
              required
              className={field}
              value={filters.recordedThrough}
              onChange={(event) =>
                update('recordedThrough', event.target.value)
              }
            />
          </label>
        )}
        <div className="self-end">
          <Button type="submit" disabled={loading}>
            Run report
          </Button>
        </div>
      </form>
      {optionsError && <p role="status">{optionsError}</p>}
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading financial report…</p>}
      {!loading &&
        (statement ? result?.attribution : dashboard?.attribution) &&
        (() => {
          const attribution = statement
            ? result?.attribution
            : dashboard?.attribution;
          return attribution?.mode === 'VERIFIED_HISTORICAL' ? (
            <p>
              Verified attribution recorded through{' '}
              {attribution.recordedThrough}. Unresolved obligations are listed
              in attribution reconciliation.
            </p>
          ) : (
            <p>
              Current property associations. Historical attribution is available
              separately.
            </p>
          );
        })()}
      {!loading && dashboard && (
        <>
          <p>
            Balances as of {dashboard.businessDate}. Recorded through{' '}
            {dashboard.recordedThrough}.
          </p>
          <p>
            Confirmed receipts track organisation funds. Property figures track
            amounts applied to obligations.
          </p>
          <MoneyList amounts={dashboard.amounts} />
          <p>
            {dashboard.integrityCount} reconciliation exceptions. Signed
            balances include affected obligations.
          </p>
        </>
      )}
      {!loading && statement && !result && !submitted && (
        <p>Select a property and date range to run a statement.</p>
      )}
      {!loading && result && (
        <>
          <h2 className="text-xl font-semibold">
            {result.property.name} · {result.property.reference}
          </h2>
          <p>
            {submitted?.filters.startDate} to {result.closing.businessDate}.
            Generated {result.generatedAt}.
          </p>
          <p>
            Opening recorded through {result.opening.recordedThrough}. Closing
            recorded through {result.closing.recordedThrough}.
          </p>
          <p>
            {submitted?.filters.mode === known
              ? 'Compares balances visible at the opening and closing cutoffs. Prior-period entries first visible during the period are marked below.'
              : 'Reconstructs the period using the same recorded-through cutoff for both balances and all movements.'}
          </p>
          {result.totals.map(({ kind, ...amounts }) => (
            <div className="space-y-2" key={kind}>
              <h3 className="font-semibold">
                {kind === 'RENT' ? 'Rent principal' : 'Penalties'}
              </h3>
              <MoneyList amounts={amounts} />
            </div>
          ))}
          {result.warnings.length > 0 && (
            <ul
              className="space-y-1"
              aria-label="Reconciliation and attribution notices"
            >
              {result.warnings.map((warning) => (
                <li key={warning.code}>
                  {warningLabels[warning.code] ?? warning.code} {warning.count}{' '}
                  obligations, signed balance KES {warning.signedOutstanding}.
                </li>
              ))}
            </ul>
          )}
          {hasPermission('finance:statement_export') && (
            <Button
              type="button"
              disabled={exporting}
              onClick={() => void download()}
            >
              {exporting ? 'Downloading…' : 'Download CSV'}
            </Button>
          )}
          <h3 className="font-semibold">Statement movements</h3>
          {result.rows.length === 0 ? (
            <p>No movements for this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr>
                    <th>Effective date</th>
                    <th>Recorded at</th>
                    <th>Reference</th>
                    <th>Obligation</th>
                    <th>Movement</th>
                    <th>Impact (KES)</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((line) => (
                    <tr className="border-t" key={line.type + line.id}>
                      <td>
                        {line.effectiveDate}
                        {line.lateRecorded ? ' · Prior period' : ''}
                      </td>
                      <td>{line.recordedAt}</td>
                      <td>{line.reference}</td>
                      <td>{line.kind}</td>
                      <td>{line.type.replace(/_/g, ' ')}</td>
                      <td>{line.impact}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {submitted && result.total > result.limit && (
            <div className="flex gap-3">
              <Button
                disabled={result.page === 1}
                onClick={() =>
                  setSubmitted({
                    ...submitted,
                    page: result.page - 1,
                    cutoff: result.closing.recordedThrough,
                  })
                }
              >
                Previous
              </Button>
              <Button
                disabled={result.page * result.limit >= result.total}
                onClick={() =>
                  setSubmitted({
                    ...submitted,
                    page: result.page + 1,
                    cutoff: result.closing.recordedThrough,
                  })
                }
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
