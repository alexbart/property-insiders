import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { tenantsApi } from '@/features/tenants/api';
import { leaseApi } from '@/features/leases/api';
import { PaymentAllocationHistory, PaymentAllocationPanel } from './PaymentAllocationPanel';

const endpoint = '/finance/payment-captures';
const location = '/finance/mpesa';
const statuses = [
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'REJECTED',
  'SUPERSEDED',
  'REVERSED',
];
const rejection = [
  'EVIDENCE_MISMATCH',
  'NOT_OUR_PAYBILL',
  'INVALID_TRANSACTION',
  'DUPLICATE_EVIDENCE',
];
const corrections = [
  'WRONG_AMOUNT',
  'WRONG_TRANSACTION_CODE',
  'WRONG_TRANSACTION_TIME',
  'INCORRECT_IDENTIFICATION',
];
const labels = (value: string) => value.replace(/_/g, ' ').toLowerCase();
const readableTime = (value: string) =>
  new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
const errorMessage = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'The payment request failed.')
    : 'The payment request failed.';
const fieldStyle = 'block w-full rounded border px-2 py-1';
type Row = {
  id: string;
  reference: string;
  status: string;
  originalAmount: string;
  netRecognisedAmount: string;
  code: string | null;
  payerPhone: string | null;
  payerName: string | null;
  accountReference: string | null;
  transactionAt: string;
  recordedAt: string;
  confirmedAt: string | null;
  effectiveDate: string | null;
  unidentified: boolean;
};
type Page = { rows: Row[]; total: number; page: number; limit: number };
type Summary = {
  pending: number;
  rejected: number;
  unidentified: number;
  confirmed: number;
  recognised: string;
  unallocated: string | null;
};
type Detail = Row & {
  paybillNumber: string | null;
  notes: string | null;
  capturedBy: string;
  confirmedBy: string | null;
  capturedByName?: string | null;
  confirmedByName?: string | null;
  suggestedTenantId: string | null;
  suggestedLeaseId: string | null;
  replacesPaymentId: string | null;
  replacedBy: { id: string; reference: string } | null;
  allocated: string;
  unallocated: string | null;
  events: Array<{
    action: string;
    userId: string | null;
    actorName?: string | null;
    requestId: string;
    createdAt: string;
    reason: string | null;
  }>;
};

export function MpesaPaymentsPage() {
  const { hasPermission } = useAuth();
  const [summary, setSummary] = useState<Summary>();
  const [filters, setFilters] = useState({
    search: '',
    status: '',
    view: 'all',
    from: '',
    through: '',
  });
  const [data, setData] = useState<Page>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState({ ...filters, page: 1 });
  useEffect(() => {
    let active = true;
    void apiClient.get<Summary>(endpoint + '/summary').then(
      ({ data }) => {
        if (active) setSummary(data);
      },
      (failure: unknown) => {
        if (active) setError(errorMessage(failure));
      },
    );
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    void apiClient
      .post<Page>(endpoint + '/search', {
        page: requested.page,
        view: requested.view,
        search: requested.search || undefined,
        status: requested.status || undefined,
        from: requested.from ? requested.from + 'T00:00:00+03:00' : undefined,
        through: requested.through
          ? requested.through + 'T23:59:59.999+03:00'
          : undefined,
      })
      .then(
        ({ data }) => {
          if (active) setData(data);
        },
        (failure: unknown) => {
          if (active) {
            setData(undefined);
            setError(errorMessage(failure));
          }
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [requested]);
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">M-Pesa payments</h1>
      {hasPermission('finance:payment_capture') && (
        <Link className="underline" to={location + '/new'}>
          Capture payment
        </Link>
      )}
      {summary && (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            ['Pending confirmation', summary.pending],
            ['Confirmed receipts', `KES ${summary.recognised}`],
            ['Unidentified', summary.unidentified],
            ['Rejected', summary.rejected],
            ...(summary.unallocated === null
              ? []
              : [['Confirmed unallocated', `KES ${summary.unallocated}`]]),
          ].map(([label, value]) => (
            <div className="rounded border p-3" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setRequested({ ...filters, page: 1 });
        }}
      >
        <label>
          Search{' '}
          <input
            className={fieldStyle}
            value={filters.search}
            maxLength={80}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            placeholder="Code, reference or payer"
          />
        </label>
        <label>
          Status{' '}
          <select
            className={fieldStyle}
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">All statuses</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {labels(status)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Register{' '}
          <select
            className={fieldStyle}
            value={filters.view}
            onChange={(e) => setFilters({ ...filters, view: e.target.value })}
          >
            <option value="all">All captures</option>
            <option value="unidentified">Unidentified</option>
            {hasPermission('finance:payment_unallocated_read') && (
              <option value="unallocated">Confirmed unallocated</option>
            )}
          </select>
        </label>
        <label>
          Transaction from{' '}
          <input
            className={fieldStyle}
            type="date"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </label>
        <label>
          Transaction through{' '}
          <input
            className={fieldStyle}
            type="date"
            value={filters.through}
            onChange={(e) =>
              setFilters({ ...filters, through: e.target.value })
            }
          />
        </label>
        <Button type="submit" disabled={busy}>
          Filter payments
        </Button>
      </form>
      {busy && <p role="status">Loading payments…</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && data?.rows.length === 0 && <p>No payment captures found.</p>}
      {!!data?.rows.length && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                {[
                  'Reference',
                  'Code',
                  'Transaction time (Nairobi)',
                  'Status',
                  'Identification',
                  'Original (KES)',
                  'Net recognised (KES)',
                ].map((label) => (
                  <th key={label} scope="col" className="p-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id} className="border-b">
                  <td className="p-2">
                    <Link className="underline" to={location + '/' + row.id}>
                      {row.reference}
                    </Link>
                  </td>
                  {[
                    row.code ?? '—',
                    readableTime(row.transactionAt),
                    labels(row.status),
                    row.unidentified ? 'Unidentified' : 'Suggested match',
                    row.originalAmount,
                    row.netRecognisedAmount,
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
      {data && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            disabled={busy || data.page <= 1}
            onClick={() => setRequested({ ...requested, page: data.page - 1 })}
          >
            Previous
          </Button>
          <span>
            Page {data.page} · {data.total} results
          </span>
          <Button
            variant="outline"
            disabled={busy || data.page * data.limit >= data.total}
            onClick={() => setRequested({ ...requested, page: data.page + 1 })}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

const blank = {
  code: '',
  amount: '',
  transactionAt: '',
  payerName: '',
  payerPhone: '',
  accountReference: '',
  notes: '',
  suggestedTenantId: '',
  suggestedLeaseId: '',
  reason: '',
};
type Option = { id: string; label: string };

export function MpesaCapturePage({
  replacement = false,
}: { replacement?: boolean } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(blank);
  const [tenantQuery, setTenantQuery] = useState('');
  const [tenants, setTenants] = useState<Option[]>([]);
  const [leases, setLeases] = useState<Option[]>([]);
  const [error, setError] = useState('');
  const [match, setMatch] = useState('');
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const replay = useRef({ payload: '', key: '' });
  const change = (field: keyof typeof blank, value: string) => {
    setInput((previous) => ({
      ...previous,
      [field]: value,
      ...(field === 'suggestedTenantId' ? { suggestedLeaseId: '' } : {}),
    }));
    if (field === 'code') setMatch('');
  };
  async function findTenants() {
    try {
      const result = await tenantsApi.list({ limit: 20, search: tenantQuery });
      setTenants(
        result.tenants.map((tenant) => ({
          id: tenant.id,
          label: `${tenant.reference} · ${tenant.firstName} ${tenant.lastName}`,
        })),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }
  useEffect(() => {
    if (!input.suggestedTenantId) {
      setLeases([]);
      return;
    }
    let active = true;
    void leaseApi.list({ limit: 30, tenantId: input.suggestedTenantId }).then(
      (result) => {
        if (active)
          setLeases(
            result.leases.map((lease) => ({
              id: lease.id,
              label: lease.reference,
            })),
          );
      },
      (failure: unknown) => {
        if (active) setError(errorMessage(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [input.suggestedTenantId]);
  async function duplicate() {
    setMatch('');
    setError('');
    try {
      const { data } = await apiClient.post<{ duplicate: boolean }>(
        endpoint + '/duplicate-check',
        { code: input.code },
      );
      setMatch(
        data.duplicate
          ? 'This code is already reserved.'
          : 'This code is available for capture.',
      );
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitLock.current) return;
    const wallTime = input.transactionAt.trim().replace(' ', 'T');
    const calendarTime = new Date(wallTime + ':00Z');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wallTime) ||
        !Number.isFinite(calendarTime.getTime()) ||
        calendarTime.toISOString().slice(0, 16) !== wallTime) {
      setError('Enter a valid Nairobi date and time in YYYY-MM-DD HH:mm format.');
      return;
    }
    submitLock.current = true;
    setBusy(true);
    setError('');
    const body = {
      ...Object.fromEntries(
        Object.entries(input).filter(([, value]) => value.trim()),
      ),
      transactionAt: wallTime + ':00+03:00',
    };
    const payload = JSON.stringify(body);
    if (replay.current.payload !== payload)
      replay.current = { payload, key: crypto.randomUUID() };
    try {
      const { data } = await apiClient.post<{ id: string }>(
        replacement ? endpoint + '/' + id + '/replace' : endpoint,
        body,
        { headers: { 'Idempotency-Key': replay.current.key } },
      );
      navigate(location + '/' + data.id);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  }
  return (
    <section className="max-w-2xl space-y-4">
      <Link
        className="underline"
        to={replacement ? location + '/' + id : location}
      >
        Back to payments
      </Link>
      <h1 className="text-2xl font-semibold">
        {replacement ? 'Replace payment capture' : 'Capture M-Pesa payment'}
      </h1>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <label>
            Transaction code{' '}
            <input
              className={fieldStyle}
              required
              maxLength={32}
              pattern="[A-Za-z0-9]{5,32}"
              value={input.code}
              onChange={(e) => change('code', e.target.value)}
            />
          </label>
          {!replacement && (
            <Button
              type="button"
              variant="outline"
              disabled={input.code.length < 5}
              onClick={() => void duplicate()}
            >
              Check for duplicate
            </Button>
          )}
          <label>
            Amount received (KES){' '}
            <input
              className={fieldStyle}
              inputMode="decimal"
              required
              pattern="[0-9]+([.][0-9]{1,2})?"
              maxLength={15}
              value={input.amount}
              onChange={(e) => change('amount', e.target.value)}
            />
          </label>
          <div>
            <label htmlFor="mpesa-transaction-time">Transaction time (Nairobi)</label>
            <input id="mpesa-transaction-time"
              className={fieldStyle}
              required
              maxLength={16}
              placeholder="YYYY-MM-DD HH:mm"
              aria-describedby="mpesa-transaction-time-format"
              value={input.transactionAt}
              onChange={(e) => change('transactionAt', e.target.value)}
            />
            <span id="mpesa-transaction-time-format" className="block text-sm">
              Use YYYY-MM-DD HH:mm in 24-hour time.
            </span>
          </div>
          {(
            [
              ['payerName', 'Payer name', 120],
              ['payerPhone', 'Payer phone', 16],
              ['accountReference', 'Account reference', 80],
              ['notes', 'Notes', 240],
            ] as const
          ).map(([field, label, length]) => (
            <label key={field}>
              {label}{' '}
              <input
                className={fieldStyle}
                maxLength={length}
                value={input[field]}
                onChange={(e) => change(field, e.target.value)}
              />
            </label>
          ))}
          <label>
            Find suggested tenant{' '}
            <input
              className={fieldStyle}
              value={tenantQuery}
              onChange={(e) => setTenantQuery(e.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!tenantQuery.trim()}
            onClick={() => void findTenants()}
          >
            Find tenant
          </Button>
          <label>
            Suggested tenant{' '}
            <select
              className={fieldStyle}
              value={input.suggestedTenantId}
              onChange={(e) => change('suggestedTenantId', e.target.value)}
            >
              <option value="">Unidentified</option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Suggested lease{' '}
            <select
              className={fieldStyle}
              value={input.suggestedLeaseId}
              onChange={(e) => change('suggestedLeaseId', e.target.value)}
            >
              <option value="">No lease selected</option>
              {leases.map((lease) => (
                <option key={lease.id} value={lease.id}>
                  {lease.label}
                </option>
              ))}
            </select>
          </label>
          {replacement && (
            <label>
              Replacement reason{' '}
              <select
                className={fieldStyle}
                required
                value={input.reason}
                onChange={(e) => change('reason', e.target.value)}
              >
                <option value="">Choose a reason</option>
                {corrections.map((reason) => (
                  <option value={reason} key={reason}>
                    {labels(reason)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
        {match && <p role="status">{match}</p>}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save for confirmation'}
        </Button>
      </form>
    </section>
  );
}

export function MpesaPaymentDetailPage() {
  const { id = '' } = useParams();
  const { hasPermission, user } = useAuth();
  const [payment, setPayment] = useState<Detail>();
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void apiClient.get<Detail>(endpoint + '/' + id).then(
      ({ data }) => {
        if (active) setPayment(data);
      },
      (failure: unknown) => {
        if (active) setError(errorMessage(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [id, revision]);
  async function review(action: 'confirm' | 'reject') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.post(
        endpoint + '/' + id + '/' + action,
        action === 'reject' ? { reason } : { verified },
      );
      refresh((value) => value + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const isMaker = user?.id === payment?.capturedBy;
  return (
    <section className="space-y-4">
      <Link className="underline" to={location}>
        M-Pesa payments
      </Link>
      {error && <p role="alert">{error}</p>}
      {!payment && !error && <p role="status">Loading payment capture…</p>}
      {payment && (
        <>
          <h1 className="text-2xl font-semibold">{payment.reference}</h1>
          <p role="status">
            {labels(payment.status)} ·{' '}
            {payment.unidentified ? 'Unidentified' : 'Suggested match'}
          </p>
          <dl className="grid gap-3 sm:grid-cols-3">
            {[
              ['Transaction code', payment.code],
              ['Paybill', payment.paybillNumber],
              ['Payer name', payment.payerName],
              ['Payer phone', payment.payerPhone],
              ['Account reference', payment.accountReference],
              [
                'Transaction time (Nairobi)',
                readableTime(payment.transactionAt),
              ],
              ['Captured at (Nairobi)', readableTime(payment.recordedAt)],
              ['Captured by', payment.capturedByName ?? 'Unknown user'],
              ['Confirmed by', payment.confirmedBy ? payment.confirmedByName ?? 'Unknown user' : null],
              ['Notes', payment.notes],
              [
                'Confirmed at (Nairobi)',
                payment.confirmedAt ? readableTime(payment.confirmedAt) : null,
              ],
              ['Ledger effective date', payment.effectiveDate],
              ['Original payment', 'KES ' + payment.originalAmount],
              ['Net recognised', 'KES ' + payment.netRecognisedAmount],
              ['Allocated', 'KES ' + payment.allocated],
              [
                'Unallocated',
                payment.unallocated === null
                  ? null
                  : 'KES ' + payment.unallocated,
              ],
            ].map(([name, value]) => (
              <div key={name} className="rounded border p-3">
                <dt>{name}</dt>
                <dd>{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
          {payment.suggestedTenantId && (
            <Link
              className="mr-3 underline"
              to={'/tenants/' + payment.suggestedTenantId}
            >
              Suggested tenant
            </Link>
          )}
          {payment.suggestedLeaseId && (
            <Link
              className="underline"
              to={'/leases/' + payment.suggestedLeaseId}
            >
              Suggested lease
            </Link>
          )}
          {payment.replacesPaymentId && (
            <p>
              <Link
                className="underline"
                to={location + '/' + payment.replacesPaymentId}
              >
                Previous capture
              </Link>
            </p>
          )}
          {payment.replacedBy && (
            <p>
              <Link
                className="underline"
                to={location + '/' + payment.replacedBy.id}
              >
                Replacement {payment.replacedBy.reference}
              </Link>
            </p>
          )}
          {payment.status === 'PENDING_CONFIRMATION' && (
            <div className="flex flex-wrap items-end gap-3">
              {hasPermission('finance:payment_confirm') &&
                (isMaker ? (
                  <p>A different administrator must confirm this payment.</p>
                ) : (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={verified}
                        disabled={busy}
                        onChange={(event) => setVerified(event.target.checked)}
                      />{' '}
                      I verified the original M-Pesa evidence.
                    </label>
                    <Button
                      type="button"
                      disabled={busy || !verified}
                      onClick={() => void review('confirm')}
                    >
                      Confirm payment
                    </Button>
                  </>
                ))}
              {hasPermission('finance:payment_reject') && (
                <>
                  <label>
                    Rejection reason{' '}
                    <select
                      className={fieldStyle}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    >
                      <option value="">Choose a reason</option>
                      {rejection.map((item) => (
                        <option value={item} key={item}>
                          {labels(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!reason || busy}
                    onClick={() => void review('reject')}
                  >
                    Reject payment
                  </Button>
                </>
              )}
            </div>
          )}
          {hasPermission('finance:payment_capture') &&
            !payment.replacedBy &&
            ['PENDING_CONFIRMATION', 'REJECTED'].includes(payment.status) && (
              <Link className="underline" to={location + '/' + id + '/replace'}>
                Replace capture
              </Link>
            )}
          {payment.status === 'CONFIRMED' && payment.unallocated != null && hasPermission('finance:allocation_post') && (
            <PaymentAllocationPanel paymentId={payment.id} available={payment.unallocated} onPosted={() => refresh((value) => value + 1)} />
          )}
          <PaymentAllocationHistory paymentId={payment.id} revision={revision} />
          <h2 className="text-lg font-semibold">Payment history</h2>
          <ul>
            {payment.events.map((event) => (
              <li
                className="border-b py-2"
                key={event.requestId + event.action}
              >
                {labels(event.action)} · {readableTime(event.createdAt)} ·{' '}
                {event.actorName ?? (event.userId ? 'Unknown user' : 'System')}{' '}
                {event.reason && `· ${labels(event.reason)}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
