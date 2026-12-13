import { EntitySelector } from '@/components/ui/EntitySelector';
import { findLedgerRecords, findVerifiedReviews } from './selector-options';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';

const endpoint = '/finance/corrections';
const field = 'rounded border p-2';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'The financial request failed.';
const actions = {
  ALLOCATION_REVERSAL: { label: 'Allocation reversal', permission: 'reversal' },
  PAYMENT_REVERSAL: {
    label: 'Payment reversal or full refund',
    permission: 'reversal',
  },
  PAYMENT_CORRECTION: {
    label: 'Confirmed payment correction',
    permission: 'correction',
  },
  ADJUSTMENT: { label: 'Rent or penalty adjustment', permission: 'adjustment' },
} as const;
type Kind = keyof typeof actions;
const isKind = (key: string): key is Kind =>
  Object.prototype.hasOwnProperty.call(actions, key);
type Impact = {
  reference: string;
  adjustment?: string;
  outstandingBefore?: string;
  outstandingAfter?: string;
  originalAmount?: string;
  unallocatedBefore?: string;
  unallocatedAfter?: string;
  netRecognisedAfter?: string;
  replacementUnallocated?: string | null;
  voidsReceipt?: string | null;
  consequences?: Array<{
    targetId: string;
    targetType: string;
    outstandingBefore: string;
    outstandingAfter: string;
  }>;
};
type Instructions = {
  kind: Kind;
  targetId: string;
  reason: string;
  evidenceReference: string;
  reversalKind?: string;
  external?: {
    transactionCode: string;
    amount: string;
    occurredAt: string;
    evidenceReviewId: string;
  };
  transactionCode?: string;
  transactionAt?: string;
  amount?: string;
  targetType?: string;
  direction?: string;
  correctsId?: string;
};
type Proposal = {
  id: string;
  makerId: string;
  kind: Kind;
  instructions: Instructions;
  preview: Impact;
  status: string;
  fingerprint: string;
  evidenceVerification?: 'LEGACY_MANUAL' | 'DOCUMENTED_MANUAL_REVIEW' | null;
  recordedAt: string;
  decision: {
    disposition: string;
    reason: string;
    checkerId: string;
    recordedAt: string;
    execution: { result: { reference: string }; effectiveDate: string } | null;
  } | null;
};
type Queue = { rows: Proposal[]; hasMore: boolean };

function ImpactDetails({ impact }: { impact: Impact }) {
  const amounts = [
    ['Original payment', impact.originalAmount],
    ['Net recognised after', impact.netRecognisedAfter],
    ['Unallocated before', impact.unallocatedBefore],
    ['Unallocated after', impact.unallocatedAfter],
    ['Replacement unallocated', impact.replacementUnallocated],
    ['Adjustment', impact.adjustment],
    ['Outstanding before', impact.outstandingBefore],
    ['Outstanding after', impact.outstandingAfter],
  ];
  return (
    <div className="space-y-1">
      <p className="font-medium">{impact.reference}</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {amounts.map(
          ([label, amount]) =>
            amount != null && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>KES {amount}</dd>
              </div>
            ),
        )}
      </dl>
      {impact.voidsReceipt && <p>Will void receipt {impact.voidsReceipt}.</p>}
      {impact.consequences?.map((row) => (
        <p key={row.targetId}>
          {row.targetType} {row.targetId} outstanding changes from KES{' '}
          {row.outstandingBefore} to KES {row.outstandingAfter}.
        </p>
      ))}
    </div>
  );
}

export function FinancialCorrectionsPage() {
  const { user, hasPermission } = useAuth();
  const [query] = useSearchParams();
  const initialKind = query.get('kind') ?? '';
  const [kind, setKind] = useState<Kind>(
    isKind(initialKind) ? initialKind : 'ALLOCATION_REVERSAL',
  );
  const [targetId, setTargetId] = useState(query.get('targetId') ?? '');
  const [targetType, setTargetType] = useState(
    query.get('targetType') ?? 'RENT',
  );
  const [reversalKind, setReversalKind] = useState('INTERNAL');
  const [direction, setDirection] = useState('CREDIT');
  const [amount, setAmount] = useState('');
  const [providerCode, setProviderCode] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [correctsId, setCorrectsId] = useState('');
  const [evidence, setEvidence] = useState('');
  const [evidenceReviewId, setEvidenceReviewId] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<{
    instructions: Instructions;
    fingerprint: string;
    amounts: Impact;
    key: string;
  }>();
  const [confirmProposal, setConfirmProposal] = useState(false);
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [queue, setQueue] = useState<Queue>();
  const [selected, setSelected] = useState<Proposal>();
  const [checkerReason, setCheckerReason] = useState('');
  const [checkerVerified, setCheckerVerified] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const previewAttempt = useRef<{ fingerprint: string; key: string }>();
  const canPropose = hasPermission(
    'finance:' + actions[kind].permission + '_propose',
  );
  const external = kind === 'PAYMENT_REVERSAL' && reversalKind !== 'INTERNAL';

  const targetKind = kind === 'ALLOCATION_REVERSAL' ? 'ALLOCATION'
    : kind === 'ADJUSTMENT' ? (targetType === 'PENALTY' ? 'PENALTY' : 'RENT_CHARGE')
    : 'PAYMENT';
  const findTargets = useCallback((query: string) => findLedgerRecords(targetKind, query), [targetKind]);
  const findAdjustments = useCallback((query: string) =>
    findLedgerRecords('ADJUSTMENT', query, targetId), [targetId]);
  const findProviderEvidence = useCallback(async (query: string) => {
    if (!targetId) return [];
    return findVerifiedReviews(targetId, reversalKind, query);
  }, [targetId, reversalKind]);

  useEffect(() => {
    let active = true;
    void apiClient.get<Queue>(endpoint, { params: { page, status } }).then(
      ({ data }) => {
        if (active) setQueue(data);
      },
      (failure: unknown) => {
        if (active) setError(message(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [page, status, reload]);

  const invalidate = () => {
    setDraft(undefined);
    setConfirmProposal(false);
  };
  async function preview(event: FormEvent) {
    event.preventDefault();
    if (pending || !canPropose) return;
    const instructions: Instructions = {
      kind,
      targetId: targetId.trim(),
      reason: reason.trim(),
      evidenceReference: evidence.trim(),
    };
    if (kind === 'PAYMENT_REVERSAL') {
      instructions.reversalKind = reversalKind;
      if (external)
        instructions.external = {
          transactionCode: providerCode,
          evidenceReviewId: evidenceReviewId.trim(),
          amount,
          occurredAt: new Date(eventTime).toISOString(),
        };
    } else if (kind === 'PAYMENT_CORRECTION') {
      instructions.amount = amount;
      if (providerCode.trim()) instructions.transactionCode = providerCode;
      instructions.transactionAt = new Date(eventTime).toISOString();
    } else if (kind === 'ADJUSTMENT') {
      Object.assign(instructions, {
        targetType,
        direction,
        amount,
        ...(correctsId.trim() ? { correctsId: correctsId.trim() } : {}),
      });
    }
    setPending(true);
    setError('');
    setNotice('');
    invalidate();
    try {
      const { data } = await apiClient.post<{
        fingerprint: string;
        amounts: Impact;
      }>(endpoint + '/preview', instructions);
      if (previewAttempt.current?.fingerprint !== data.fingerprint) {
        previewAttempt.current = {
          fingerprint: data.fingerprint,
          key: crypto.randomUUID(),
        };
      }
      setDraft({ instructions, ...data, key: previewAttempt.current.key });
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }

  async function submitProposal() {
    if (!draft || !confirmProposal || pending) return;
    setPending(true);
    setError('');
    try {
      const { data } = await apiClient.post<{ proposal: Proposal }>(
        endpoint,
        { instructions: draft.instructions, fingerprint: draft.fingerprint },
        {
          headers: { 'Idempotency-Key': draft.key },
        },
      );
      setNotice(
        'Proposal ' +
          data.proposal.id +
          ' is ' +
          data.proposal.status.toLowerCase() +
          '.',
      );
      invalidate();
      setReload((value) => value + 1);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }

  async function review(disposition: 'APPROVED' | 'REJECTED') {
    if (!selected || !checkerVerified || !checkerReason.trim() || pending)
      return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const { data } = await apiClient.post<{ proposal: Proposal }>(
        endpoint + '/' + selected.id + '/decision',
        {
          disposition,
          verified: true,
          reason: checkerReason.trim(),
          fingerprint: selected.fingerprint,
        },
      );
      setSelected(data.proposal);
      setNotice('Proposal ' + data.proposal.status.toLowerCase() + '.');
      setReload((value) => value + 1);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }

  const canReview =
    selected?.status === 'PENDING' &&
    selected.makerId !== user?.id &&
    hasPermission('finance:' + actions[selected.kind].permission + '_approve');
  return (
    <section className="space-y-4">
      <Link to="/finance" className="underline">
        Financial ledger
      </Link>
      <h1 className="text-2xl font-semibold">Financial corrections</h1>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <form
        className="rounded border p-4"
        onSubmit={(event) => void preview(event)}
        onChange={invalidate}
      >
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
          <legend className="font-semibold">Prepare a correction</legend>
          <label className="grid gap-1">
            Action
            <select
              className={field}
              value={kind}
              onChange={(event) => {
                if (!isKind(event.target.value)) return;
                setKind(event.target.value);
                setTargetId('');
                setCorrectsId('');
                setEvidenceReviewId('');
              }}
            >
              {Object.entries(actions)
                .filter(([, action]) =>
                  hasPermission('finance:' + action.permission + '_propose'),
                )
                .map(([value, action]) => (
                  <option key={value} value={value}>
                    {action.label}
                  </option>
                ))}
            </select>
          </label>
          <EntitySelector key={targetKind} label="Target record" required controlClass={field}
            preload search={findTargets} value={targetId}
            selected={targetId ? { id: targetId, label: "Selected target" } : undefined} onChange={(id) => {
              setTargetId(id);
              setCorrectsId('');
              setEvidenceReviewId('');
            }} />
          {kind === 'PAYMENT_REVERSAL' && (
            <label className="grid gap-1">
              Reversal type
              <select
                className={field}
                value={reversalKind}
                onChange={(event) => {
                  setReversalKind(event.target.value);
                  setEvidenceReviewId('');
                }}
              >
                <option value="INTERNAL">Internal reversal</option>
                <option value="EXTERNAL_REVERSAL">
                  Completed provider reversal
                </option>
                <option value="REFUND">Completed full refund</option>
              </select>
            </label>
          )}
          {kind === 'ADJUSTMENT' && (
            <>
              <label className="grid gap-1">
                Obligation
                <select
                  className={field}
                  value={targetType}
                  onChange={(event) => {
                    setTargetType(event.target.value);
                    setTargetId('');
                    setCorrectsId('');
                  }}
                >
                  <option value="RENT">Rent</option>
                  <option value="PENALTY">Penalty</option>
                </select>
              </label>
              <label className="grid gap-1">
                Direction
                <select
                  className={field}
                  value={direction}
                  onChange={(event) => setDirection(event.target.value)}
                >
                  <option value="CREDIT">Credit</option>
                  <option value="DEBIT">Debit</option>
                </select>
              </label>
              <EntitySelector key={targetId} label="Original adjustment (if correcting)"
                controlClass={field} preload search={findAdjustments} disabled={!targetId}
                value={correctsId} onChange={setCorrectsId} />
            </>
          )}
          {(external ||
            kind === 'PAYMENT_CORRECTION' ||
            kind === 'ADJUSTMENT') && (
            <label className="grid gap-1">
              Amount (KES)
              <input
                className={field}
                inputMode="decimal"
                maxLength={16}
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
          )}
          {(external || kind === 'PAYMENT_CORRECTION') && (
            <>
              <label className="grid gap-1">
                M-Pesa transaction code
                <input
                  className={field}
                  required={external}
                  maxLength={32}
                  value={providerCode}
                  onChange={(event) => setProviderCode(event.target.value)}
                />
              </label>
              <label className="grid gap-1">
                Transaction date and time (local)
                <input
                  className={field}
                  type="datetime-local"
                  required
                  value={eventTime}
                  onChange={(event) => setEventTime(event.target.value)}
                />
              </label>
            </>
          )}
          {external && (
            <div className="grid gap-1">
              <EntitySelector key={targetId + ':' + reversalKind} label="Verified provider review"
                required controlClass={field} preload search={findProviderEvidence} disabled={!targetId}
                value={evidenceReviewId} onChange={setEvidenceReviewId} />
              <Link
                className="underline"
                to={
                  '/finance/evidence-reviews?paymentId=' +
                  encodeURIComponent(targetId) +
                  '&kind=' +
                  reversalKind
                }
              >
                Open provider evidence reviews
              </Link>
            </div>
          )}
          <label className="grid gap-1">
            Evidence reference
            <input
              className={field}
              required
              maxLength={120}
              value={evidence}
              onChange={(event) => setEvidence(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Reason
            <textarea
              className={field}
              required
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <Button type="submit" disabled={!canPropose || pending}>
            Preview correction
          </Button>
        </fieldset>
        {external && (
          <p className="mt-2">
            Record only a completed provider event. This workflow does not send
            money.
          </p>
        )}
      </form>
      {draft && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="font-semibold">Proposed ledger impact</h2>
          <ImpactDetails impact={draft.amounts} />
          <label>
            <input
              type="checkbox"
              checked={confirmProposal}
              onChange={(event) => setConfirmProposal(event.target.checked)}
            />{' '}
            Submit for independent review
          </label>
          <Button
            disabled={!confirmProposal || pending}
            onClick={() => void submitProposal()}
          >
            Submit proposal
          </Button>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Approval queue and history</h2>
        <label>
          Proposal status{' '}
          <select
            className={field}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="PENDING">Pending</option>
            <option value="EXECUTED">Executed</option>
            <option value="REJECTED">Rejected</option>
            <option value="ALL">All</option>
          </select>
        </label>
        {queue?.rows.length === 0 && <p>No proposals in this view.</p>}
        <ul className="space-y-2">
          {queue?.rows.map((row) => (
            <li key={row.id}>
              <button
                className="underline"
                onClick={() => {
                  setSelected(row);
                  setCheckerVerified(false);
                  setCheckerReason('');
                }}
              >
                {actions[row.kind].label} · {row.preview.reference} ·{' '}
                {row.status.toLowerCase()}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous proposals
          </Button>
          <Button
            variant="outline"
            disabled={!queue?.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Next proposals
          </Button>
        </div>
      </section>
      {selected && (
        <section className="space-y-2 rounded border p-4">
          <h2 className="font-semibold">
            {actions[selected.kind].label} · {selected.status.toLowerCase()}
          </h2>
          <ImpactDetails impact={selected.preview} />
          <p>Reason {selected.instructions.reason}</p>
          <p>Evidence {selected.instructions.evidenceReference}</p>
          {selected.evidenceVerification === 'LEGACY_MANUAL' && (
            <p>Legacy manual verification</p>
          )}
          {selected.instructions.external?.evidenceReviewId && (
            <Link
              className="underline"
              to={
                '/finance/evidence-reviews?paymentId=' +
                selected.instructions.targetId
              }
            >
              Evidence review {selected.instructions.external.evidenceReviewId}
            </Link>
          )}
          {selected.instructions.external && (
            <p>
              Provider event {selected.instructions.external.transactionCode} ·
              KES {selected.instructions.external.amount} ·{' '}
              {selected.instructions.external.occurredAt}
            </p>
          )}
          {selected.instructions.transactionCode && (
            <p>
              Replacement transaction {selected.instructions.transactionCode} ·
              KES {selected.instructions.amount} ·{' '}
              {selected.instructions.transactionAt}
            </p>
          )}
          <p>
            Proposed by {selected.makerId} · {selected.recordedAt}
          </p>
          {selected.decision && (
            <p>
              Reviewed by {selected.decision.checkerId} ·{' '}
              {selected.decision.recordedAt} · {selected.decision.reason}
            </p>
          )}
          {selected.decision?.execution && (
            <p>
              Posted {selected.decision.execution.result.reference} on{' '}
              {selected.decision.execution.effectiveDate.slice(0, 10)}
            </p>
          )}
          {selected.status === 'PENDING' && selected.makerId === user?.id && (
            <p>A different administrator must review this proposal.</p>
          )}
          {canReview && (
            <div className="grid gap-2">
              <label className="grid gap-1">
                Review reason
                <textarea
                  className={field}
                  value={checkerReason}
                  maxLength={1000}
                  onChange={(event) => setCheckerReason(event.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={checkerVerified}
                  onChange={(event) => setCheckerVerified(event.target.checked)}
                />{' '}
                I reviewed the evidence and ledger impact
              </label>
              <div className="flex gap-2">
                <Button
                  disabled={
                    pending || !checkerVerified || !checkerReason.trim()
                  }
                  onClick={() => void review('APPROVED')}
                >
                  Approve and post
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    pending || !checkerVerified || !checkerReason.trim()
                  }
                  onClick={() => void review('REJECTED')}
                >
                  Reject proposal
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
