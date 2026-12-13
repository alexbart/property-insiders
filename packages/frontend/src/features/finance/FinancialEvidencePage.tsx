import { EntitySelector } from '@/components/ui/EntitySelector';
import { findFinanceTenants, findPayments } from './selector-options';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';

const endpoint = '/finance/evidence-reviews';
const field = 'rounded border p-2';
const describe = (value: string) => value.replace(/_/g, ' ').toLowerCase();
type Review = {
  id: string;
  kind: string;
  outcome: string;
  method: string;
  paymentId: string;
  tenantId: string | null;
  reviewerId: string;
  reviewedAt: string;
  documentReference: string;
  eventReference: string | null;
  eventAmount: string | null;
  eventAt: string | null;
  findings: string;
  reuseReason: string | null;
};

export function FinancialEvidencePage() {
  const { hasPermission } = useAuth();
  const [query] = useSearchParams();
  const paymentFilter = query.get('paymentId') ?? '';
  const [paymentId, setPaymentId] = useState(paymentFilter);
  const [kind, setKind] = useState(query.get('kind') ?? 'ATTRIBUTION');
  const [outcome, setOutcome] = useState('VERIFIED');
  const [method, setMethod] = useState('MANUAL_DOCUMENT_REVIEW');
  const [tenantId, setTenantId] = useState(query.get('tenantId') ?? '');
  const [documentReference, setDocumentReference] = useState('');
  const [findings, setFindings] = useState('');
  const [reuseReason, setReuseReason] = useState('');
  const [eventReference, setEventReference] = useState('');
  const [eventAmount, setEventAmount] = useState('');
  const [eventAt, setEventAt] = useState('');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<{ rows: Review[]; hasMore: boolean }>();
  const [record, setRecord] = useState<Review>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    void apiClient
      .get<{ rows: Review[]; hasMore: boolean }>(endpoint, {
        params: { page, paymentId: paymentFilter || undefined },
      })
      .then(
        ({ data }) => {
          if (active) setList(data);
        },
        (failure: unknown) => {
          if (active)
            setError(
              failure instanceof Error
                ? failure.message
                : 'Evidence reviews could not be loaded.',
            );
        },
      );
    return () => {
      active = false;
    };
  }, [page, paymentFilter, refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !confirmed) return;
    setPending(true);
    setError('');
    setRecord(undefined);
    try {
      const { data } = await apiClient.post<Review>(endpoint, {
        kind,
        outcome,
        method,
        paymentId,
        documentReference,
        findings,
        ...(reuseReason.trim() ? { reuseReason } : {}),
        ...(kind === 'ATTRIBUTION'
          ? { tenantId }
          : {
              provider: 'MPESA',
              eventReference,
              ...(eventAmount ? { eventAmount } : {}),
              ...(eventAt ? { eventAt: new Date(eventAt).toISOString() } : {}),
            }),
      });
      setRecord(data);
      setConfirmed(false);
      setRefresh(refresh + 1);
      setPage(1);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Evidence review could not be recorded.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-4">
      <Link className="underline" to="/finance">
        Financial ledger
      </Link>
      <h1 className="text-2xl font-semibold">Financial evidence reviews</h1>
      <p>
        Record what you independently checked. These reviews document human
        verification.
      </p>
      {error && <p role="alert">{error}</p>}
      {record && (
        <p role="status">
          Review {record.id} recorded as {describe(record.outcome)}. Use this
          review ID for issuance or correction.
        </p>
      )}
      {hasPermission('finance:evidence_review') && (
        <form
          className="rounded border p-4"
          onSubmit={(event) => void submit(event)}
        >
          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={pending}>
            <legend className="font-semibold">Record evidence review</legend>
            <label>
              Evidence type
              <select
                className={field}
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="ATTRIBUTION">Receipt attribution</option>
                <option value="REFUND">Full refund</option>
                <option value="EXTERNAL_REVERSAL">Provider reversal</option>
              </select>
            </label>
            <label>
              Outcome
              <select
                className={field}
                value={outcome}
                onChange={(event) => {
                  setOutcome(event.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="VERIFIED">Verified</option>
                <option value="DISPUTED">Disputed</option>
                <option value="INCOMPLETE">Incomplete</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </label>
            <label>
              Review method
              <select
                className={field}
                value={method}
                onChange={(event) => setMethod(event.target.value)}
              >
                <option value="MANUAL_DOCUMENT_REVIEW">
                  Manual document review
                </option>
                <option value="MANUAL_PROVIDER_PORTAL_REVIEW">
                  Manual provider portal review
                </option>
              </select>
            </label>
            <EntitySelector label="Original payment" controlClass={field} required preload search={findPayments}
              value={paymentId} selected={paymentFilter ? { id: paymentFilter, label: "Linked payment" } : undefined}
              onChange={(id) => { setPaymentId(id); setConfirmed(false); }} />
            {kind === 'ATTRIBUTION' ? (
              <EntitySelector label="Tenant" controlClass={field} required preload search={findFinanceTenants}
                value={tenantId} selected={query.get("tenantId") ? { id: query.get("tenantId")!, label: "Linked tenant" } : undefined}
                onChange={(id) => { setTenantId(id); setConfirmed(false); }} />
            ) : (
              <>
                <label>
                  M-Pesa event reference
                  <input
                    className={field}
                    required
                    value={eventReference}
                    onChange={(event) => setEventReference(event.target.value)}
                  />
                </label>
                <label>
                  Completed amount (KES)
                  <input
                    className={field}
                    required={outcome === 'VERIFIED'}
                    value={eventAmount}
                    onChange={(event) => setEventAmount(event.target.value)}
                  />
                </label>
                <label>
                  Completed event time (local)
                  <input
                    className={field}
                    type="datetime-local"
                    required={outcome === 'VERIFIED'}
                    value={eventAt}
                    onChange={(event) => setEventAt(event.target.value)}
                  />
                </label>
              </>
            )}
            <label>
              Document reference
              <input
                className={field}
                required
                maxLength={120}
                value={documentReference}
                onChange={(event) => setDocumentReference(event.target.value)}
              />
            </label>
            <label>
              Review findings
              <textarea
                className={field}
                required
                maxLength={1000}
                value={findings}
                onChange={(event) => setFindings(event.target.value)}
              />
            </label>
            <label>
              Reason for using this document across payments
              <textarea
                className={field}
                maxLength={1000}
                value={reuseReason}
                onChange={(event) => setReuseReason(event.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />{' '}
              I checked the evidence and confirm these findings
            </label>
            <Button type="submit" disabled={!confirmed || pending}>
              Save evidence review
            </Button>
          </fieldset>
        </form>
      )}
      {paymentFilter && (
        <Link className="underline" to="/finance/evidence-reviews">
          View all reviews
        </Link>
      )}
      <h2 className="text-lg font-semibold">Review history</h2>
      {list?.rows.length === 0 && <p>No evidence reviews in this view.</p>}
      <ul className="divide-y">
        {list?.rows.map((row) => (
          <li className="space-y-1 py-3" key={row.id}>
            <p className="font-medium">
              {describe(row.kind)} · {describe(row.outcome)} ·{' '}
              {describe(row.method)}
            </p>
            <p>
              Review ID {row.id} · Payment {row.paymentId}
              {row.tenantId && ' · Tenant ' + row.tenantId}
            </p>
            <p>
              Document {row.documentReference} · Reviewer {row.reviewerId} ·{' '}
              {row.reviewedAt}
            </p>
            {row.eventReference && (
              <p>
                Event {row.eventReference} ·{' '}
                {row.eventAmount ?? 'amount unverified'} ·{' '}
                {row.eventAt ?? 'time unverified'}
              </p>
            )}
            <p>{row.findings}</p>
            {row.reuseReason && <p>Document reuse: {row.reuseReason}</p>}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Previous reviews
        </Button>
        <Button
          variant="outline"
          disabled={!list?.hasMore}
          onClick={() => setPage(page + 1)}
        >
          Next reviews
        </Button>
      </div>
    </section>
  );
}
