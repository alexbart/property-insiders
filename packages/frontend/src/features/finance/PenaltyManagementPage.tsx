import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';

type Page<T> = { rows: T[]; hasMore: boolean };
type Charge = {
  id: string;
  reference: string;
  dueDate: string;
  lease: { reference: string; tenant: { reference: string } };
};
type Preview = {
  rentChargeId: string;
  tenantName: string;
  leaseReference: string;
  dueDate: string;
  graceEnd: string;
  accrualDate: string;
  recordedThrough: string;
  rate: string;
  principal: string;
  roundedDailyAssessment: string;
  originalRent: string;
  grossAssessed: string;
  capHeadroom: string;
  proposedPenalty: string;
  status: string;
  warnings: string[];
  policyVersion: string;
  fingerprint: string;
  postingEnabled: boolean;
};
type Assessment = {
  id: string;
  reference: string;
  amount: string;
  accrualDate: string;
  effectiveDate: string;
};

const endpoint = '/finance/penalties/charges';
const labels: Record<string, string> = {
  ELIGIBLE: 'Eligible',
  IN_GRACE: 'Within grace period',
  ALREADY_ASSESSED: 'Already assessed',
  CHARGE_NOT_VISIBLE: 'Charge was not posted by the selected cutoff',
  SETTLED: 'Rent settled',
  CAP_REACHED: 'Cap reached',
  ROUNDS_TO_ZERO: 'Daily assessment rounds to zero',
  REVIEW_REQUIRED: 'Review required',
  HISTORICAL_PREVIEW_ONLY: 'Historical preview only',
  LEASE_STATUS_REVIEW: 'Lease status requires review',
  ACTIVE_DISPUTE: 'Active payment dispute',
  LINKED_PAYMENT_REQUIRES_REVIEW:
    'Linked payment pending confirmation or allocation',
  UNRECONCILED_RENT_BALANCE: 'Unreconciled rent balance',
  BALANCE_CHANGED_AFTER_CUTOFF:
    'Rent balance changed after the assessment cutoff',
};
const describe = (value: string) => labels[value] ?? value;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The request failed.';

export function PenaltyManagementPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('finance:penalty_read');
  const canPost = hasPermission('finance:penalty_post');
  const [search, setSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [charges, setCharges] = useState<Page<Charge>>();
  const [selected, setSelected] = useState('');
  const [date, setDate] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [historyPage, setHistoryPage] = useState(1);
  const [history, setHistory] = useState<Page<Assessment>>();
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [assessment, setAssessment] = useState<Assessment>();
  const lastAttempt = useRef<{ fingerprint: string; key: string }>();

  useEffect(() => {
    let active = true;
    void apiClient
      .get<Page<Charge>>(endpoint, {
        params: { page, search: searchQuery || undefined },
      })
      .then(
        ({ data }) => {
          if (active) setCharges(data);
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [page, searchQuery]);

  useEffect(() => {
    if (!selected || !canRead) return;
    let active = true;
    void apiClient
      .get<Page<Assessment>>(endpoint + '/' + selected + '/history', {
        params: { page: historyPage },
      })
      .then(
        ({ data }) => {
          if (active) setHistory(data);
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [selected, historyPage, assessment, canRead]);

  async function calculate() {
    setPending(true);
    setError('');
    setConfirmed(false);
    setPreview(undefined);
    setAssessment(undefined);
    try {
      const { data } = await apiClient.get<Preview>(
        endpoint + '/' + selected + '/preview',
        { params: { accrualDate: date || undefined } },
      );
      setPreview(data);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  async function post() {
    if (
      !preview ||
      !confirmed ||
      !preview.postingEnabled ||
      preview.status !== 'ELIGIBLE'
    )
      return;
    setPending(true);
    setError('');
    if (lastAttempt.current?.fingerprint !== preview.fingerprint) {
      lastAttempt.current = {
        fingerprint: preview.fingerprint,
        key: crypto.randomUUID(),
      };
    }
    try {
      const { data } = await apiClient.post<{ assessment: Assessment }>(
        endpoint + '/' + preview.rentChargeId + '/assessments',
        {
          accrualDate: preview.accrualDate,
          fingerprint: preview.fingerprint,
          confirmed: true,
        },
        { headers: { 'Idempotency-Key': lastAttempt.current.key } },
      );
      setAssessment(data.assessment);
      setPreview(undefined);
      setConfirmed(false);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-5 p-4">
      <Link to="/finance" className="underline">
        Financial ledger
      </Link>
      <h1 className="text-2xl font-semibold">Penalty management</h1>
      {error && <p role="alert">{error}</p>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setSearchQuery(search.trim());
        }}
      >
        <label className="grid gap-1">
          Charge, lease or tenant reference
          <input
            className="rounded border p-2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            maxLength={64}
          />
        </label>
        <Button type="submit">Search</Button>
      </form>
      {charges?.rows.length === 0 && <p>No posted rent charges match.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          Posted rent charge
          <select
            className="rounded border p-2"
            value={selected}
            disabled={pending}
            onChange={(event) => {
              setSelected(event.target.value);
              setPreview(undefined);
              setAssessment(undefined);
              setHistory(undefined);
              setHistoryPage(1);
            }}
          >
            <option value="">Select a charge</option>
            {charges?.rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.reference} · {row.lease.tenant.reference} · due{' '}
                {row.dueDate}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="outline"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          Previous charges
        </Button>
        <Button
          variant="outline"
          disabled={!charges?.hasMore}
          onClick={() => setPage(page + 1)}
        >
          Next charges
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          Accrual date (defaults to the latest closed Nairobi day)
          <input
            type="date"
            className="rounded border p-2"
            value={date}
            disabled={pending}
            onChange={(event) => {
              setDate(event.target.value);
              setPreview(undefined);
            }}
          />
        </label>
        <Button
          disabled={!selected || pending}
          onClick={() => void calculate()}
        >
          Calculate preview
        </Button>
      </div>
      {preview && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">
            {preview.tenantName} · {preview.leaseReference}
          </h2>
          <p>{describe(preview.status)}</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {[
              ['Contractual due date', preview.dueDate],
              ['Grace period ends', preview.graceEnd],
              ['Accrual date (Nairobi)', preview.accrualDate],
              ['Recorded through (UTC)', preview.recordedThrough],
              ['Unpaid rent principal', 'KES ' + preview.principal],
              ['Daily rate', Number(preview.rate) * 100 + '%'],
              [
                'Rounded daily assessment',
                'KES ' + preview.roundedDailyAssessment,
              ],
              ['Original rent cap', 'KES ' + preview.originalRent],
              ['Gross penalties assessed', 'KES ' + preview.grossAssessed],
              ['Remaining cap', 'KES ' + preview.capHeadroom],
              ['Proposed penalty', 'KES ' + preview.proposedPenalty],
              ['Policy version', preview.policyVersion],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {preview.warnings.length > 0 && (
            <ul className="list-disc pl-5">
              {preview.warnings.map((warning) => (
                <li key={warning}>{describe(warning)}</li>
              ))}
            </ul>
          )}
          {!preview.postingEnabled && (
            <p>Penalty posting is disabled in this deployment.</p>
          )}
          {canPost &&
            preview.postingEnabled &&
            preview.status === 'ELIGIBLE' &&
            !preview.warnings.includes('HISTORICAL_PREVIEW_ONLY') && (
              <div className="space-y-2">
                <label className="block">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />{' '}
                  Confirm this assessment
                </label>
                <Button
                  disabled={!confirmed || pending}
                  onClick={() => void post()}
                >
                  Post assessment
                </Button>
              </div>
            )}
        </section>
      )}
      {assessment && (
        <p role="status">
          Assessment {assessment.reference} posted for KES {assessment.amount}.
        </p>
      )}
      {selected && canRead && history && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Assessment history</h2>
          {history.rows.length === 0 && (
            <p>No assessments posted for this charge.</p>
          )}
          <ul>
            {history.rows.map((row) => (
              <li className="border-b py-2" key={row.id}>
                {row.reference} · Accrued {row.accrualDate} · Posted{' '}
                {row.effectiveDate} · KES {row.amount}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={historyPage === 1}
              onClick={() => setHistoryPage(historyPage - 1)}
            >
              Previous assessments
            </Button>
            <Button
              variant="outline"
              disabled={!history.hasMore}
              onClick={() => setHistoryPage(historyPage + 1)}
            >
              Next assessments
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
