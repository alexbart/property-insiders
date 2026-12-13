import { EntitySelector } from '@/components/ui/EntitySelector';
import { findFinanceTenants, findPayments, findVerifiedReviews } from './selector-options';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';

const endpoint = '/finance/receipts';
const field = 'rounded border p-2';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'The financial request failed.';
type Receipt = {
  id: string;
  number: string;
  status: 'ISSUED' | 'VOID';
  evidenceVerification?: 'LEGACY_MANUAL' | 'DOCUMENTED_MANUAL_REVIEW';
  paymentReference: string;
  tenantName: string;
  amount: string;
  unallocated: string;
  allocatedToRent: string;
  issuedAt: string;
  replacesNumber: string | null;
  replacement: { number: string } | null;
  void: { at: string; reference: string } | null;
};

export function ReceiptsPage() {
  const { hasPermission } = useAuth();
  const [query] = useSearchParams();
  const paymentFilter = query.get('paymentId') ?? '';
  const [paymentId, setPaymentId] = useState(paymentFilter);
  const [tenantId, setTenantId] = useState(query.get('tenantId') ?? '');
  const [evidence, setEvidence] = useState('');
  const findEvidence = useCallback(async (query: string) => {
    if (!paymentId || !tenantId) return [];
    return findVerifiedReviews(paymentId, 'ATTRIBUTION', query, tenantId);
  }, [paymentId, tenantId]);
  const [verified, setVerified] = useState(false);
  const [showIssue, setShowIssue] = useState(query.get('issue') === 'true');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<{ rows: Receipt[]; hasMore: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issued, setIssued] = useState('');
  const attempt = useRef<{ payload: string; key: string }>();

  useEffect(() => {
    let active = true;
    void apiClient
      .get<{ rows: Receipt[]; hasMore: boolean }>(endpoint, {
        params: { page, paymentId: paymentFilter || undefined },
      })
      .then(
        ({ data }) => {
          if (active) setList(data);
        },
        (failure: unknown) => {
          if (active) setError(message(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [page, paymentFilter, revision]);

  async function issue(event: FormEvent) {
    event.preventDefault();
    if (busy || !verified) return;
    const input = {
      paymentId: paymentId.trim(),
      tenantId: tenantId.trim(),
      evidenceReviewId: evidence.trim(),
    };
    const payload = JSON.stringify(input);
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    setIssued('');
    try {
      const { data } = await apiClient.post<{
        receipt: Receipt;
        replayed: boolean;
      }>(endpoint, input, {
        headers: { 'Idempotency-Key': attempt.current.key },
      });
      setIssued(
        data.receipt.number + (data.replayed ? ' already issued.' : ' issued.'),
      );
      setVerified(false);
      setRevision((value) => value + 1);
      setPage(1);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  async function download(row: Receipt) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.get<Blob>(
        endpoint + '/' + row.id + '/pdf',
        { responseType: 'blob' },
      );
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        row.number + (row.status === 'VOID' ? '-void' : '') + '.pdf';
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <Link to="/finance" className="underline">
        Financial ledger
      </Link>
      <h1 className="text-2xl font-semibold">Payment receipts</h1>
      {error && <p role="alert">{error}</p>}
      {issued && <p role="status">{issued}</p>}
      {hasPermission('finance:receipt_issue') && (
        <>
          <Button variant="outline" onClick={() => setShowIssue(!showIssue)}>
            {showIssue ? 'Hide issuance form' : 'Issue a receipt'}
          </Button>
          {showIssue && (
            <form
              onSubmit={(event) => void issue(event)}
              className="space-y-3 rounded border p-4"
            >
              <fieldset disabled={busy} className="grid gap-3">
                <legend className="font-semibold">
                  Verify payment attribution
                </legend>
                <EntitySelector label="Payment" controlClass={field} required preload search={findPayments}
                  value={paymentId} selected={paymentFilter ? { id: paymentFilter, label: "Linked payment" } : undefined}
                  onChange={(id) => {
                    setPaymentId(id);
                    setEvidence('');
                    setVerified(false);
                  }} />
                <EntitySelector label="Verified tenant" controlClass={field} required preload search={findFinanceTenants}
                  value={tenantId} selected={query.get("tenantId") ? { id: query.get("tenantId")!, label: "Linked tenant" } : undefined}
                  onChange={(id) => {
                    setTenantId(id);
                    setEvidence('');
                    setVerified(false);
                  }} />
                <EntitySelector key={paymentId + ':' + tenantId} label="Verified attribution review"
                  controlClass={field} required preload search={findEvidence} disabled={!paymentId || !tenantId}
                  value={evidence} onChange={(id) => { setEvidence(id); setVerified(false); }} />
                <label>
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(event) => setVerified(event.target.checked)}
                  />{' '}
                  I matched the verified evidence review to this payment and
                  tenant
                </label>
                <Link
                  className="underline"
                  to={
                    '/finance/evidence-reviews?paymentId=' +
                    encodeURIComponent(paymentId) +
                    '&tenantId=' +
                    encodeURIComponent(tenantId)
                  }
                >
                  Open attribution evidence reviews
                </Link>
                <p>
                  A receipt acknowledges funds received. Rent settlement is
                  recorded through allocations.
                </p>
                <Button type="submit" disabled={!verified || busy}>
                  Issue verified receipt
                </Button>
              </fieldset>
            </form>
          )}
        </>
      )}
      {paymentFilter && (
        <Link className="underline" to="/finance/receipts">
          View all receipts
        </Link>
      )}
      {!list && !error && <p role="status">Loading receipts…</p>}
      {list?.rows.length === 0 && <p>No receipts found.</p>}
      <ul className="divide-y">
        {list?.rows.map((row) => (
          <li className="space-y-2 py-3" key={row.id}>
            <div className="flex flex-wrap items-center gap-4">
              <h2 className="font-semibold">{row.number}</h2>
              {row.status === 'VOID' && (
                <strong className="text-red-700">Void</strong>
              )}
              <span>KES {row.amount}</span>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void download(row)}
              >
                Download {row.status === 'VOID' ? 'void copy' : 'PDF'}
              </Button>
            </div>
            <p>
              {row.paymentReference} · {row.tenantName} · Issued{' '}
              {new Date(row.issuedAt).toLocaleString('en-KE', {
                timeZone: 'Africa/Nairobi',
              })}
            </p>
            <p>
              KES {row.allocatedToRent} allocated to rent · KES{' '}
              {row.unallocated} unallocated at issuance
            </p>
            {row.void && <p>Voided by reversal {row.void.reference}</p>}
            {row.evidenceVerification === 'LEGACY_MANUAL' && (
              <p>Legacy manual verification</p>
            )}
            {row.replacesNumber && <p>Replaces receipt {row.replacesNumber}</p>}
            {row.replacement && (
              <p>Replacement receipt {row.replacement.number}</p>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Previous receipts
        </Button>
        <Button
          variant="outline"
          disabled={!list?.hasMore}
          onClick={() => setPage(page + 1)}
        >
          Next receipts
        </Button>
      </div>
    </section>
  );
}
