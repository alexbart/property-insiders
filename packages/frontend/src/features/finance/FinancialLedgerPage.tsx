import { handoverUiEnabled } from '@/features/inspections/InspectionHandoversPage';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { message } from '@/features/leases/api';

type Params = Record<string, string | number | undefined>;
type Summary = {
  businessDate: string;
  balances: Record<string, string | null>;
  integrity: { negativeObligations: number; negativePayments: number | null };
};
type Entry = {
  id: string;
  reference: string;
  effectiveDate: string;
  type: string;
  status: string;
  amount: string;
  originalAmount?: string;
  netRecognisedAmount?: string;
  outstanding?: string;
  allocated?: string;
  unallocated?: string;
  adjusted?: string;
  settlement?: string;
  receiptNumber?: string;
  receiptStatus?: string;
  replacementPaymentReference?: string;
  originalPaymentReference?: string;
  correctsAdjustmentId?: string;
  reversalKind?: string;
  relatedAllocations?: Array<{ id?: string; reference: string; amount: string; effectiveDate: string; reversed: boolean }>;
  method?: string;
  direction?: string;
  leaseId?: string | null;
};
type Register = { rows: Entry[]; total: number; limit: number };
const views = {
  ledger: 'Ledger',
  'rent-charges': 'Rent charges',
  payments: 'Payments',
} as const;
const labels: Record<string, string> = {
  postedRent: 'Posted rent',
  adjustedRent: 'Adjusted rent',
  rentOutstanding: 'Rent outstanding',
  overdueRent: 'Overdue rent',
  postedPenalties: 'Posted penalties',
  adjustedPenalties: 'Adjusted penalties',
  penaltyOutstanding: 'Penalties outstanding',
  totalOutstanding: 'Total outstanding',
  allocations: 'Net allocations',
  netPayments: 'Net payments',
  unallocated: 'Unallocated receipts',
};

function useFinance<T>(path: string, params: Params = {}) {
  const key = JSON.stringify(params);
  const [result, setResult] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  const requestKey = path + key;
  useEffect(() => {
    if (!path) return;
    let active = true;
    void apiClient.get<T>(path, { params: JSON.parse(key) as Params }).then(
      ({ data }) => {
        if (active) setResult({ key: requestKey, data });
      },
      (error: unknown) => {
        if (active) setResult({ key: requestKey, error: message(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [path, key, requestKey]);
  return result?.key === requestKey ? result : undefined;
}

export function FinancialSummary({
  path,
  params,
}: {
  path: string;
  params?: Params;
}) {
  const result = useFinance<Summary>(path, params);
  if (result?.error) return <p role="alert">{result.error}</p>;
  if (!result?.data) return <p role="status">Loading financial summary…</p>;
  const { balances, integrity, businessDate } = result.data;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Balances as of {businessDate}</h2>
      {!!(integrity.negativeObligations || integrity.negativePayments) && (
        <p role="alert">Some balances require reconciliation.</p>
      )}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Object.entries(labels)
          .filter(([key]) => balances[key] != null)
          .map(([key, label]) => (
            <div key={key} className="rounded-lg border p-3">
              <dt className="text-sm">{label}</dt>
              <dd className="font-semibold tabular-nums">
                KES {balances[key]}
              </dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

export function FinancialLedgerPage() {
  const { hasPermission, hasRole } = useAuth();
  const [initialCharge] = useState(
    () => new URLSearchParams(window.location.search).get('rentCharge') ?? '',
  );
  const [view, setView] = useState<keyof typeof views>(
    initialCharge ? 'rent-charges' : 'ledger',
  );
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [date, setDate] = useState('');
  const [recorded, setRecorded] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialCharge);
  const cutoff = {
    businessDate: date || undefined,
    recordedThrough: recorded ? new Date(recorded).toISOString() : undefined,
  };
  const permitted = hasPermission('finance:read');
  const result = useFinance<Register>(permitted ? `/finance/${view}` : '', {
    ...cutoff,
    search,
    kind: view === 'ledger' && kind ? kind : undefined,
    page,
  });
  const details = useFinance<Entry>(
    permitted && selected && view !== 'ledger'
      ? `/finance/${view}/${selected}`
      : '',
    cutoff,
  );
  const reset = () => {
    setPage(1);
    setSelected('');
  };
  if (!permitted)
    return (
      <p role="alert">Financial access is unavailable for your account.</p>
    );
  const data = result?.data;
  const entryDetail =
    view === 'ledger'
      ? data?.rows.find((row) => row.id === selected)
      : details?.data;
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">Financial ledger</h1>
      {hasPermission('finance:receipt_read') && <Link className="mr-4 underline" to="/finance/receipts">Payment receipts</Link>}
      {hasPermission('finance:evidence_read') && <Link className="mr-4 underline" to="/finance/corrections">Financial corrections</Link>}
      {hasPermission('finance:evidence_read') && <Link className="mr-4 underline" to="/finance/evidence-reviews">Evidence reviews</Link>}
      {hasPermission('finance:penalty_preview') && <Link className="mr-4 underline" to="/finance/penalties">Penalty management</Link>}
      {hasPermission('finance:dashboard_read') && <Link className="mr-4 underline" to="/finance/dashboard">Financial dashboard</Link>}
      {handoverUiEnabled && <Link className="mr-4 underline" to="/inspection-handovers">Annex 1 handovers</Link>}
      {hasPermission('finance:statement_read') && <Link className="mr-4 underline" to="/finance/statements">Property statements</Link>}
      {hasPermission('finance:arrears_read') && <Link className="mr-4 underline" to="/finance/arrears">Arrears and balances</Link>}
      {hasPermission('finance:payment_read') && <Link className="mr-4 underline" to="/finance/mpesa">M-Pesa payments</Link>}
      {hasRole('ADMIN') && hasPermission('finance:billing_preview') && (
        <Link className="mr-4 underline" to="/finance/garbage-fee">Garbage fee preview</Link>
      )}
      {hasPermission('finance:billing_preview') && (
        <Link className="underline" to="/finance/billing">
          Rent Billing
        </Link>
      )}
      <div className="flex flex-wrap gap-3">
        <label>
          Reference{' '}
          <input
            className="block rounded border p-1"
            maxLength={64}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          Business date (Nairobi){' '}
          <input
            className="block rounded border p-1"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          Recorded through (local time){' '}
          <input
            className="block rounded border p-1"
            type="datetime-local"
            value={recorded}
            onChange={(e) => {
              setRecorded(e.target.value);
              reset();
            }}
          />
        </label>
        {view === 'ledger' && (
          <label>
            Entry type{' '}
            <select
              className="block rounded border p-1"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                reset();
              }}
            >
              <option value="">All types</option>
              {[
                'RENT_CHARGE',
                'PENALTY',
                'ADJUSTMENT',
                'ALLOCATION',
                'ALLOCATION_REVERSAL',
                'PAYMENT',
                'PAYMENT_REVERSAL',
              ].map((type) => (
                <option key={type} value={type}>
                  {type.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {hasPermission('finance:summary_read') && (
        <FinancialSummary path="/finance/summary" params={cutoff} />
      )}
      <div className="flex flex-wrap gap-2" aria-label="Financial registers">
        {(Object.keys(views) as Array<keyof typeof views>).map((key) => (
          <Button
            key={key}
            variant={view === key ? 'primary' : 'outline'}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              reset();
            }}
          >
            {views[key]}
          </Button>
        ))}
      </div>
      {result?.error && <p role="alert">{result.error}</p>}
      {!result && <p role="status">Loading financial entries…</p>}
      {data && !data.rows.length && <p>No financial entries found.</p>}
      {!!data?.rows.length && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                {[
                  'Reference',
                  'Type',
                  'Effective date',
                  'Status',
                  'Direction',
                  ...(view === 'payments'
                    ? [
                        'Original payment (KES)',
                        'Net recognised (KES)',
                        'Applied to your leases (KES)',
                      ]
                    : [
                        view === 'ledger'
                          ? 'Event amount (KES)'
                          : 'Amount (KES)',
                      ]),
                ].map((label) => (
                  <th className="p-2" scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((entry) => (
                <tr key={entry.id} className="border-b">
                  <td className="p-2">
                    <button
                      className="underline"
                      onClick={() => setSelected(entry.id)}
                    >
                      {entry.reference}
                    </button>
                    {entry.leaseId && (
                      <Link
                        className="block text-sm underline"
                        to={`/leases/${entry.leaseId}`}
                      >
                        Related lease
                      </Link>
                    )}
                  </td>
                  <td className="p-2">{entry.type.replace(/_/g, ' ')}</td>
                  <td className="p-2">{entry.effectiveDate}</td>
                  <td className="p-2">{entry.status}</td>
                  <td className="p-2">{entry.direction ?? '—'}</td>
                  {view === 'payments' ? (
                    <>
                      <td className="p-2 tabular-nums">
                        {entry.originalAmount ?? '—'}
                      </td>
                      <td className="p-2 tabular-nums">
                        {entry.netRecognisedAmount ?? '—'}
                      </td>
                      <td className="p-2 tabular-nums">
                        {entry.originalAmount === undefined
                          ? entry.allocated
                          : '—'}
                      </td>
                    </>
                  ) : (
                    <td className="p-2 tabular-nums">{entry.amount}</td>
                  )}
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
            disabled={page <= 1}
            onClick={() => {
              setPage(page - 1);
              setSelected('');
            }}
          >
            Previous
          </Button>
          <span>
            Page {page} · {data.total} entries
          </span>
          <Button
            variant="outline"
            disabled={page * data.limit >= data.total}
            onClick={() => {
              setPage(page + 1);
              setSelected('');
            }}
          >
            Next
          </Button>
        </div>
      )}
      {selected && (
        <section className="rounded-lg border p-3" aria-label="Entry details">
          <Button variant="outline" onClick={() => setSelected('')}>
            Close details
          </Button>
          {details?.error && <p role="alert">{details.error}</p>}
          {!details && view !== 'ledger' && <p role="status">Loading entry…</p>}
          {entryDetail && (
            <dl className="space-y-1">
              <dt>Reference</dt>
              <dd>{entryDetail.reference}</dd>
              {entryDetail.type === 'PAYMENT' &&
              entryDetail.originalAmount !== undefined ? (
                <>
                  <dt>Original payment</dt>
                  <dd>KES {entryDetail.originalAmount}</dd>
                  <dt>Net recognised</dt>
                  <dd>KES {entryDetail.netRecognisedAmount}</dd>
                </>
              ) : (
                <>
                  <dt>
                    {view === 'payments'
                      ? 'Applied to your leases'
                      : view === 'ledger'
                        ? 'Event amount'
                        : 'Amount'}
                  </dt>
                  <dd>KES {entryDetail.amount}</dd>
                </>
              )}
              {entryDetail.receiptNumber && (
                <div><dt>Receipt</dt><dd><Link className="underline" to={'/finance/receipts?paymentId=' + entryDetail.id}>{entryDetail.receiptNumber} · {entryDetail.receiptStatus}</Link></dd></div>
              )}
              {entryDetail.replacementPaymentReference && <div><dt>Replacement payment</dt><dd>{entryDetail.replacementPaymentReference}</dd></div>}
              {entryDetail.originalPaymentReference && <div><dt>Original payment</dt><dd>{entryDetail.originalPaymentReference}</dd></div>}
              {entryDetail.reversalKind && <div><dt>Reversal type</dt><dd>{entryDetail.reversalKind.replace(/_/g, ' ')}</dd></div>}
              {entryDetail.correctsAdjustmentId && <div><dt>Corrects adjustment</dt><dd>{entryDetail.correctsAdjustmentId}</dd></div>}
              {entryDetail.type === 'PAYMENT' && entryDetail.status === 'CONFIRMED' && entryDetail.netRecognisedAmount !== '0.00' && (
                <div className="flex flex-wrap gap-3">
                  {hasPermission('finance:receipt_issue') && !entryDetail.receiptNumber && <Link className="underline" to={'/finance/receipts?issue=true&paymentId=' + entryDetail.id}>Issue receipt</Link>}
                  {hasPermission('finance:reversal_propose') && <Link className="underline" to={'/finance/corrections?kind=PAYMENT_REVERSAL&targetId=' + entryDetail.id}>Propose reversal or refund</Link>}
                  {hasPermission('finance:correction_propose') && <Link className="underline" to={'/finance/corrections?kind=PAYMENT_CORRECTION&targetId=' + entryDetail.id}>Propose replacement</Link>}
                </div>
              )}
              {(entryDetail.type === 'RENT_CHARGE' || entryDetail.type === 'PENALTY') && hasPermission('finance:adjustment_propose') && (
                <Link className="underline" to={'/finance/corrections?kind=ADJUSTMENT&targetType=' + (entryDetail.type === 'PENALTY' ? 'PENALTY' : 'RENT') + '&targetId=' + entryDetail.id}>Propose adjustment</Link>
              )}
              {entryDetail.method && (
                <>
                  <dt>Method</dt>
                  <dd>{entryDetail.method}</dd>
                </>
              )}
              {(
                ['adjusted', 'allocated', 'unallocated', 'outstanding'] as const
              ).map(
                (key) =>
                  entryDetail[key] !== undefined &&
                  !(
                    view === 'payments' &&
                    key === 'allocated' &&
                    entryDetail.originalAmount === undefined
                  ) && (
                    <div key={key}>
                      <dt className="capitalize">{key}</dt>
                      <dd>KES {entryDetail[key]}</dd>
                    </div>
                  ),
              )}
              {entryDetail.settlement && <><dt>Settlement</dt><dd>{entryDetail.settlement.replace(/_/g, ' ').toLowerCase()}</dd></>}
              {!!entryDetail.relatedAllocations?.length && <>
                <dt>Recent allocations</dt>
                <dd><ul>{entryDetail.relatedAllocations.map((row) => <li key={row.reference}>
                  {row.reference} · KES {row.amount} · {row.effectiveDate}{row.reversed ? ' · Reversed' : ''}
                  {row.id && !row.reversed && hasPermission('finance:reversal_propose') && (
                    <Link className="ml-2 underline" to={'/finance/corrections?kind=ALLOCATION_REVERSAL&targetId=' + row.id}>Propose allocation reversal</Link>
                  )}
                </li>)}</ul></dd>
              </>}
            </dl>
          )}
        </section>
      )}
    </section>
  );
}
