import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { formatEat } from '@/lib/format-eat';
import { ForbiddenPage } from '@/pages/ForbiddenPage';

export const darajaSandboxEnabled =
  import.meta.env['VITE_DARAJA_SANDBOX_ENABLED'] === 'true';
export const darajaSandboxPath = '/finance/mpesa/sandbox';
const endpoint = '/finance/daraja-sandbox';

type Receipt = {
  id: string;
  shortcode: string;
  transactionCode: string;
  amount: string;
  transactionAt: string;
  accountReference: string | null;
  receivedAt: string;
  conflictAt: string | null;
  _count: { sms: number };
};
type Page = { rows: Receipt[]; total: number; page: number };
type Evidence = Receipt & {
  suggestedLease: { id: string; reference: string } | null;
  matchStatus: 'CONFLICT' | 'AMBIGUOUS' | 'MATCHED' | 'UNMATCHED';
  phoneMatches: boolean | null;
  nameMatches: boolean | null;
  existingCapture: { id: string; reference: string } | null;
  payment?: { id: string; reference: string; status: string } | null;
  captureEnabled?: boolean;
  verifiedAt?: string | null;
  verificationRef?: string | null;
  sms: Array<{ id: string; text: string; recordedAt: string }>;
};

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Daraja sandbox request failed.';
}

function useEvidence<T>(path: string, revision: number) {
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    void apiClient.get<T>(path, { signal: controller.signal }).then(
      ({ data }) => {
        if (!controller.signal.aborted) setResult({ path, revision, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ path, revision, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [path, revision]);
  return result?.path === path && result.revision === revision
    ? result
    : undefined;
}

export function DarajaSandboxPage() {
  const { id } = useParams();
  if (!darajaSandboxEnabled) return <ForbiddenPage />;
  return (
    <section className="space-y-4">
      <header>
        <Link
          to={id ? darajaSandboxPath : '/finance/mpesa'}
          className="text-sm text-primary-700 underline"
        >
          {id ? 'Back to Daraja sandbox' : 'Back to M-Pesa payments'}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900">
          Daraja sandbox
        </h1>
        <p className="text-sm text-slate-600">
          Paybill callback receipts and supporting SMS evidence for test
          transactions.
        </p>
      </header>
      {id ? <ReceiptEvidence key={id} id={id} /> : <ReceiptList />}
    </section>
  );
}

function ReceiptList() {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const result = useEvidence<Page>(endpoint + '?page=' + page, revision);
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setRevision((value) => value + 1)}
      >
        Refresh callbacks
      </Button>
      {!result && <p role="status">Loading sandbox callbacks…</p>}
      {result?.error && (
        <p role="alert" className="text-red-700">
          {result.error}
        </p>
      )}
      {result?.data && (
        <>
          {result.data.rows.length === 0 ? (
            <p>No sandbox callbacks on this page.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    {[
                      'Transaction',
                      'Paybill',
                      'Account reference',
                      'Amount (KES)',
                      'Received (EAT)',
                      'Evidence',
                    ].map((label) => (
                      <th
                        scope="col"
                        key={label}
                        className="whitespace-nowrap p-3"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {result.data.rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row" className="p-3">
                        <Link
                          className="text-primary-700 underline"
                          to={
                            darajaSandboxPath + '/' + encodeURIComponent(row.id)
                          }
                        >
                          {row.transactionCode}
                        </Link>
                      </th>
                      <td className="p-3">{row.shortcode}</td>
                      <td className="break-words p-3">
                        {row.accountReference ?? '—'}
                      </td>
                      <td className="p-3 tabular-nums">{row.amount}</td>
                      <td className="p-3">{formatEat(row.receivedAt)}</td>
                      <td className="p-3">
                        {row._count.sms > 0
                          ? row._count.sms + ' SMS attached'
                          : 'Callback received'}
                        {row.conflictAt && (
                          <span className="block text-amber-800">
                            Conflicting callback
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(page > 1 || result.data.total > 25) && (
            <nav
              aria-label="Sandbox receipt pages"
              className="flex items-center justify-end gap-3"
            >
              <Button
                variant="secondary"
                disabled={page === 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </Button>
              <span className="text-sm">
                Page {page} of {Math.max(1, Math.ceil(result.data.total / 25))}
              </span>
              <Button
                variant="secondary"
                disabled={page * 25 >= result.data.total}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

function ReceiptEvidence({ id }: { id: string }) {
  const { hasPermission } = useAuth();
  const path = endpoint + '/' + encodeURIComponent(id);
  const [revision, setRevision] = useState(0);
  const [text, setText] = useState('');
  const [verificationRef, setVerificationRef] = useState('');
  const [statementVerified, setStatementVerified] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [saved, setSaved] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const result = useEvidence<Evidence>(path, revision);
  const receipt = result?.data;

  async function linkCapture(event: FormEvent) {
    event.preventDefault();
    if (capturing || !verificationRef.trim() || !statementVerified) return;
    setCapturing(true);
    setCaptureError('');
    try {
      await apiClient.post(path + '/capture', { verificationRef, statementVerified });
      setRevision((value) => value + 1);
    } catch (error) {
      setCaptureError(errorMessage(error));
    } finally {
      setCapturing(false);
    }
  }

  async function attach(event: FormEvent) {
    event.preventDefault();
    if (saving || !text.trim()) return;
    setSaving(true);
    setFormError('');
    setSaved('');
    try {
      const { data } = await apiClient.post<{ created: boolean }>(
        path + '/sms',
        { text },
      );
      setSaved(
        data.created
          ? 'Supporting SMS attached.'
          : 'This SMS is already attached.',
      );
      setText('');
      setRevision((value) => value + 1);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {!result && <p role="status">Loading receipt evidence…</p>}
      {result?.error && (
        <p role="alert" className="text-red-700">
          {result.error}
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-md bg-teal-50 p-3 text-teal-900">
          {saved}
        </p>
      )}
      {receipt && (
        <>
          <section className="space-y-3 rounded-lg border bg-white p-4">
            <h2 className="font-semibold">
              Callback {receipt.transactionCode}
            </h2>
            {receipt.conflictAt && (
              <p role="alert" className="text-amber-800">
                A later callback used this transaction code with different
                details. Review the original receipt against the sandbox record.
              </p>
            )}
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              {[
                ['Paybill', receipt.shortcode],
                ['Account reference', receipt.accountReference ?? '—'],
                ['Amount', 'KES ' + receipt.amount],
                ['Transaction time (EAT)', formatEat(receipt.transactionAt)],
                ['Callback received (EAT)', formatEat(receipt.receivedAt)],
                [
                  'Suggested lease',
                  receipt.suggestedLease ? (
                    <Link
                      to={
                        '/leases/' +
                        encodeURIComponent(receipt.suggestedLease.id)
                      }
                      className="text-primary-700 underline"
                    >
                      {receipt.suggestedLease.reference}
                    </Link>
                  ) : (
                    receipt.matchStatus === 'AMBIGUOUS'
                      ? 'Multiple leases match. Review the account reference.'
                      : receipt.matchStatus === 'CONFLICT'
                        ? 'Conflicting receipt. Review before matching.'
                        : 'No eligible lease matched the account reference'
                  ),
                ],
                ['Payer phone', receipt.phoneMatches == null ? 'Unavailable for comparison' : receipt.phoneMatches ? 'Matches tenant' : 'Differs from tenant — review'],
                ['Payer name', receipt.nameMatches == null ? 'Unavailable for comparison' : receipt.nameMatches ? 'Matches tenant' : 'Differs from tenant — review'],
                ['Existing payment capture', receipt.existingCapture
                  ? <Link className="text-primary-700 underline" to={'/finance/mpesa/' + encodeURIComponent(receipt.existingCapture.id)}>{receipt.existingCapture.reference}</Link>
                  : 'None found'],
              ].map(([label, value], index) => (
                <div key={index}>
                  <dt className="text-slate-600">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          {(receipt.payment || receipt.captureEnabled) && (
            <section className="space-y-3 rounded-lg border bg-white p-4">
              <h2 className="font-semibold">Verified payment capture</h2>
              {receipt.payment ? (
                <p className="text-sm">
                  <Link className="text-primary-700 underline" to={'/finance/mpesa/' + encodeURIComponent(receipt.payment.id)}>
                    {receipt.payment.reference}
                  </Link>
                  {' · '}{receipt.payment.status.replace(/_/g, ' ').toLowerCase()}
                  {receipt.verificationRef && (' · Statement reference ' + receipt.verificationRef)}
                </p>
              ) : !receipt.conflictAt && hasPermission('finance:payment_capture') && (
                <form className="space-y-3" onSubmit={(event) => void linkCapture(event)}>
                  <label className="block text-sm font-medium">
                    Statement evidence reference
                    <input className="mt-1 block w-full max-w-md rounded-md border p-2" required maxLength={120}
                      value={verificationRef} onChange={(event) => setVerificationRef(event.target.value)} />
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={statementVerified}
                      onChange={(event) => setStatementVerified(event.target.checked)} />
                    I verified the code, amount, time, Paybill and account reference against the sandbox statement.
                  </label>
                  {captureError && <p role="alert" className="text-red-700">{captureError}</p>}
                  <Button type="submit" disabled={capturing || !statementVerified || !verificationRef.trim()}>
                    Link or create pending capture
                  </Button>
                </form>
              )}
            </section>
          )}
          <section className="space-y-3 rounded-lg border bg-white p-4">
            <h2 className="font-semibold">Supporting SMS</h2>
            {receipt.sms.length === 0 && (
              <p className="text-sm text-slate-600">No SMS attached.</p>
            )}
            {receipt.sms.map((sms) => (
              <article
                key={sms.id}
                className="space-y-1 border-l-2 pl-3 text-sm"
              >
                <time dateTime={sms.recordedAt} className="text-slate-600">
                  {formatEat(sms.recordedAt)}
                </time>
                <p className="whitespace-pre-wrap break-words">{sms.text}</p>
              </article>
            ))}
            {hasPermission('finance:payment_capture') && (
              <form
                className="space-y-3"
                onSubmit={(event) => void attach(event)}
              >
                <label className="block text-sm font-medium">
                  M-Pesa confirmation SMS
                  <textarea
                    rows={4}
                    required
                    value={text}
                    maxLength={1000}
                    onChange={(event) => setText(event.target.value)}
                    className="mt-1 block w-full rounded-md border border-gray-300 p-2"
                  />
                </label>
                <p className="text-sm text-slate-600">
                  Use a test message beginning with the transaction code and
                  containing the callback amount in KES.
                </p>
                {formError && (
                  <p role="alert" className="text-red-700">
                    {formError}
                  </p>
                )}
                <Button type="submit" disabled={saving || !text.trim()}>
                  {saving ? 'Attaching…' : 'Attach supporting SMS'}
                </Button>
              </form>
            )}
          </section>
        </>
      )}
    </>
  );
}
