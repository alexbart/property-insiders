import { refreshWorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';
import {
  EntitySelector,
  type EntityOption,
} from '@/components/ui/EntitySelector';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';
import { prepareEvidencePhoto } from '@/lib/prepare-evidence-photo';

export const showDepositReviews =
  import.meta.env.DEV || import.meta.env.VITE_HOSTED_UAT === 'true';
const root = '/deposit-deductions';
const input = 'rounded border px-3 py-2 dark:bg-slate-900';
const money = (minor: number) =>
  new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(
    minor / 100,
  );
const localDate = (value: string) =>
  new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
function minor(value: string) {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value))
    throw new Error('Enter a valid KES amount.');
  return Math.round(Number(value) * 100);
}
type Item = {
  note: string;
  amountMinor: number;
  costReference: string;
  damageReportId?: string;
};
type Row = {
  id: string;
  leaseReference: string;
  property: string;
  status: string;
  items?: Item[];
  particulars?: Array<Pick<Item, 'note' | 'amountMinor'>>;
  totalMinor?: number;
  heldMinor?: number | null;
  deliveredAt?: string | null;
  publishedAt?: string | null;
  deadline?: string | null;
  verifiedAt?: string | null;
  balanceEvidence?: string | null;
  deliveryEvidence?: string | null;
  dispute?: { itemIndexes: number[]; reason: string } | null;
  disputeReview?: string | null;
  returnReason?: string | null;
};
const blank = { note: '', amount: '', costReference: '', damageReportId: '' };

function Photo({ id }: { id: string }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  if (url)
    return (
      <img
        className="max-h-64 max-w-full"
        src={url}
        alt="Deposit case damage evidence"
      />
    );
  return (
    <>
      <button
        type="button"
        className={input}
        onClick={() => {
          setError(false);
          void apiClient
            .get<Blob>(root + '/' + id + '/photo', { responseType: 'blob' })
            .then(
              ({ data }) => setUrl(URL.createObjectURL(data)),
              () => setError(true),
            );
        }}
      >
        View optional photo
      </button>
      {error && <p role="status">No photo could be opened.</p>}
    </>
  );
}


type Accounting = {
  approvedMinor?: number;
  postedMinor: number;
  reversedMinor: number;
  netDeductedMinor: number;
  remainingMinor?: number;
  verifiedHeldMinor?: number;
  openingMinor?: number;
  afterPostingMinor?: number | null;
  preview?: string | null;
  proposalId?: string | null;
  position?: { source: string; evidence: string; openingMinor: number } | null;
  movements?: Array<{ id: string; kind: string; amountMinor: number; recordedAt: string }>;
};

function DepositAccounting({ id, finance, admin }: { id: string; finance: boolean; admin: boolean }) {
  const path = root + '/' + id + '/accounting';
  const [row, setRow] = useState<Accounting>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(action?: Record<string, unknown>) {
    setBusy(true);
    setStatus('');
    try {
      if (action) await apiClient.post(path, action);
      setRow((await apiClient.get<Accounting>(path)).data);
      setStatus(action ? 'Deposit accounting updated.' : '');
    } catch (error) {
      const response = (error as { response?: { data?: { error?: { message?: string } } } }).response;
      setStatus(response?.data?.error?.message ?? 'Deposit accounting could not be loaded or updated.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Deposit accounting" className="space-y-3">
      {!row && <button type="button" className={input} disabled={busy} onClick={() => void submit()}>View deposit accounting</button>}
      {row && (
        <>
          <dl>
            {row.approvedMinor !== undefined && <><dt>Approved deduction</dt><dd>{money(row.approvedMinor)}</dd></>}
            <dt>Posted</dt><dd>{money(row.postedMinor)}</dd>
            <dt>Reversed</dt><dd>{money(row.reversedMinor)}</dd>
            <dt>Net deducted</dt><dd>{money(row.netDeductedMinor)}</dd>
            {row.remainingMinor !== undefined && <><dt>Remaining held</dt><dd>{money(row.remainingMinor)}</dd></>}
            {row.afterPostingMinor != null && <><dt>Remaining after posting</dt><dd>{money(row.afterPostingMinor)}</dd></>}
          </dl>
          {row.position && <p>Custody reference {row.position.source}. {row.position.evidence}</p>}
          {!!row.movements?.length && <ul aria-label="Deposit history">{row.movements.map((entry) =>
            <li key={entry.id}>{entry.kind.replace(/_/g, ' ')} · {money(entry.amountMinor)} · {localDate(entry.recordedAt)} EAT</li>
          )}</ul>}
          {finance && !row.position && (
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              try {
                void submit({ action: 'PREPARE_POSITION', source: data.get('source'), evidence: data.get('evidence'), openingMinor: minor(String(data.get('opening'))) });
              } catch {
                setStatus('Enter a valid KES amount.');
              }
            }}>
              <label className="block">Custody reference <input className={input} name="source" required minLength={3} maxLength={120} /></label>
              <label className="block">Restricted evidence reference <input className={input} name="evidence" required minLength={3} maxLength={2000} /></label>
              <label className="block">Opening deposit in KES <input className={input} name="opening" inputMode="decimal" required /></label>
              <button className={input} disabled={busy}>Prepare custody position</button>
            </form>
          )}
          {finance && row.position && !row.openingMinor && (
            <button type="button" className={input} disabled={busy} onClick={() => void submit({ action: 'VERIFY_POSITION' })}>Verify opening balance</button>
          )}
          {finance && row.preview && (
            <button type="button" className={input} disabled={busy} onClick={() => void submit({ action: 'POST', preview: row.preview })}>Post approved deduction</button>
          )}
          {finance && row.postedMinor > 0 && !row.proposalId && (
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              void submit({ action: 'PROPOSE_REVERSAL', reason: new FormData(event.currentTarget).get('reason') });
            }}>
              <label className="block">Full reversal reason <input className={input} name="reason" required minLength={3} maxLength={2000} /></label>
              <button className={input} disabled={busy}>Propose full reversal</button>
            </form>
          )}
          {admin && row.proposalId && !row.reversedMinor && (
            <button type="button" className={input} disabled={busy} onClick={() => void submit({ action: 'REVERSE', proposalId: row.proposalId })}>Approve and execute full reversal</button>
          )}
          <button type="button" className={input} disabled={busy} onClick={() => void submit()}>Refresh deposit accounting</button>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}

export function DepositDeductionPage() {
  const { hasRole } = useAuth();
  const admin = hasRole('ADMIN');
  const finance = hasRole('FINANCE_OFFICER');
  const caretaker = hasRole('CARETAKER');
  const manager = hasRole('PROPERTY_MANAGER');
  const tenant = hasRole('TENANT');
  const allowed =
    showDepositReviews &&
    (admin || finance || caretaker || manager || tenant || hasRole('LANDLORD'));
  const [rows, setRows] = useState<Row[]>([]);
  const [revision, setRevision] = useState(0);
  const [leaseReference, setLeaseReference] = useState('');
  const searchLeases = useCallback(
    async (q: string) =>
      (
        await apiClient.get<{ options: EntityOption[] }>(root + '/options', {
          params: { q },
        })
      ).data.options,
    [revision],
  );
  const searchReports = useCallback(
    async (q: string) =>
      (
        await apiClient.get<{ options: EntityOption[] }>(root + '/options', {
          params: { q, leaseReference },
        })
      ).data.options,
    [leaseReference],
  );
  const [draft, setDraft] = useState([blank]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [decision, setDecision] = useState<{ id: string; action: string }>();
  useEffect(() => {
    if (!allowed) return;
    let current = true;
    setLoaded(false);
    void apiClient
      .get<{ cases: Row[]; hasMore: boolean }>(root, { params: { page } })
      .then(
        ({ data }) => {
          if (current) {
            setRows(data.cases);
            setHasMore(data.hasMore);
            setLoaded(true);
          }
        },
        (cause) => {
          if (current) {
            setRows([]);
            setHasMore(false);
            setLoaded(true);
            setError(
              cause instanceof Error ? cause.message : 'Could not load cases.',
            );
          }
        },
      );
    return () => {
      current = false;
    };
  }, [allowed, page, revision]);

  async function save(
    path: string,
    fields: () => object | Promise<object>,
    success?: () => void,
  ) {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await apiClient.post(path, await fields());
      refreshWorkflowNotifications();
      success?.();
      setDecision(undefined);
      setRevision((value) => value + 1);
      setFeedback('Case updated.');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save the case.',
      );
    } finally {
      setBusy(false);
    }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void save(
      root,
      async () => {
        const photo = fields.get('photo');
        return {
          leaseReference,
          items: draft.map((row) => ({
            note: row.note,
            amountMinor: minor(row.amount),
            costReference: row.costReference,
            ...(row.damageReportId.trim()
              ? { damageReportId: row.damageReportId.trim() }
              : {}),
          })),
          photo:
            photo instanceof File && photo.size
              ? await prepareEvidencePhoto(photo)
              : undefined,
        };
      },
      () => {
        form.reset();
        setLeaseReference('');
        setDraft([blank]);
        setPage(1);
      },
    );
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision) return;
    const fields = new FormData(event.currentTarget);
    const { id, action } = decision;
    void save(root + '/' + id + '/decision', () => {
      if (action === 'DISPUTE' && !fields.getAll('item').length)
        throw new Error('Select at least one item to dispute.');
      return {
        action,
        ...(action === 'VERIFY_BALANCE'
          ? {
              heldMinor: minor(String(fields.get('held'))),
              evidence: fields.get('evidence'),
            }
          : {}),
        ...(action === 'VERIFY_DELIVERY'
          ? { evidence: fields.get('evidence') }
          : {}),
        ...(['DISPUTE', 'RESOLVE', 'RETURN'].includes(action)
          ? { reason: fields.get('reason') }
          : {}),
        ...(action === 'DISPUTE'
          ? { itemIndexes: fields.getAll('item').map(Number) }
          : {}),
        ...(action === 'RESOLVE'
          ? { uphold: fields.get('outcome') === 'uphold' }
          : {}),
      };
    });
  }

  if (!allowed) return <h1>Deposit deduction review is unavailable</h1>;
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Deposit deduction review</h1>
      <p>
        UAT proposals and approvals only. The tenant has 14 days from verified
        delivery to dispute an item.
      </p>
      {feedback && <p role="status">{feedback}</p>}
      {error && <p role="alert">{error}</p>}
      {caretaker && (
        <form className="space-y-3 rounded border p-4" onSubmit={prepare}>
          <h2 className="text-lg font-semibold">
            Prepare a deduction statement
          </h2>
          <EntitySelector
            label="Lease reference"
            controlClass={input}
            value={leaseReference}
            required
            disabled={busy}
            search={searchLeases}
            preload
            onChange={(value) => {
              setLeaseReference(value);
              setDraft((current) =>
                current.map((item) => ({ ...item, damageReportId: '' })),
              );
            }}
          />
          {draft.map((row, index) => (
            <fieldset className="grid gap-2 rounded border p-3" key={index}>
              <legend>Item {index + 1}</legend>
              {(
                [
                  ['note', 'Damage note'],
                  ['amount', 'Amount (KES)'],
                  ['costReference', 'Tenant-visible quote or cost reference'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="grid gap-1">
                  {label}
                  <input
                    className={input}
                    value={row[key]}
                    required
                    maxLength={key === 'amount' ? 10 : 2000}
                    onChange={(event) =>
                      setDraft((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, [key]: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
              ))}
              <EntitySelector
                key={leaseReference}
                label="Damage report (optional)"
                controlClass={input}
                placeholder="No damage report"
                value={row.damageReportId}
                disabled={!leaseReference || busy}
                search={searchReports}
                preload
                onChange={(value) =>
                  setDraft((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, damageReportId: value }
                        : item,
                    ),
                  )
                }
              />
              {draft.length > 1 && (
                <button
                  className={input}
                  type="button"
                  onClick={() =>
                    setDraft((current) => current.filter((_, i) => i !== index))
                  }
                >
                  Remove item
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className={input}
            disabled={draft.length >= 15}
            onClick={() => setDraft((current) => [...current, blank])}
          >
            Add item
          </button>
          <label className="block">
            Evidence photo (optional, recommended){' '}
            <input
              type="file"
              name="photo"
              accept="image/jpeg,image/png,image/webp"
            />
          </label>
          <button className={input} disabled={busy}>
            Submit statement
          </button>
        </form>
      )}
      {!loaded ? (
        <p role="status">Loading cases…</p>
      ) : rows.length === 0 ? (
        <p>No deduction cases.</p>
      ) : (
        rows.map((row) => {
          const actions: Array<[string, string]> = [];
          if (finance && row.status === 'SUBMITTED')
            actions.push(
              row.verifiedAt
                ? ['PUBLISH', 'Publish to tenant']
                : ['VERIFY_BALANCE', 'Verify held deposit'],
            );
          if (row.status === 'PUBLISHED' && !row.deliveredAt) {
            if (tenant) actions.push(['ACKNOWLEDGE', 'Acknowledge delivery']);
            if (finance)
              actions.push(['VERIFY_DELIVERY', 'Record verified delivery']);
          }
          if (
            tenant &&
            row.status === 'PUBLISHED' &&
            row.deadline &&
            Date.parse(row.deadline) > Date.now() &&
            !row.dispute
          )
            actions.push(['DISPUTE', 'Dispute an item']);
          if (manager && row.status === 'DISPUTED')
            actions.push(['RESOLVE', 'Review dispute']);
          if (
            admin &&
            row.status === 'PUBLISHED' &&
            row.deadline &&
            Date.parse(row.deadline) <= Date.now()
          )
            actions.push(['APPROVE', 'Approve statement']);
          if (admin && ['SUBMITTED', 'PUBLISHED'].includes(row.status))
            actions.push(['RETURN', 'Return statement']);
          return (
            <article className="space-y-2 rounded border p-4" key={row.id}>
              <h2 className="font-semibold">
                {row.leaseReference} · {row.status.replace(/_/g, ' ')}
              </h2>
              <p>{row.property}</p>
              {row.particulars && (
                <>
                  <h3 className="font-medium">Proposed deductions by item</h3>
                  <ol className="list-decimal pl-5">
                    {row.particulars.map(({ note, amountMinor }, index) => (
                      <li key={index}>{note} · {money(amountMinor)}</li>
                    ))}
                  </ol>
                </>
              )}
              {row.items && (
                <>
                  <ol className="list-decimal pl-5">
                    {row.items.map((item, index) => (
                      <li key={index}>
                        {item.note} · {money(item.amountMinor)} ·{' '}
                        {item.costReference}
                      </li>
                    ))}
                  </ol>
                  <p>Proposed deduction: {money(row.totalMinor ?? 0)}</p>
                  {typeof row.heldMinor === 'number' && (
                    <p>
                      Verified held: {money(row.heldMinor)} · Estimated
                      remainder: {money(row.heldMinor - (row.totalMinor ?? 0))}
                    </p>
                  )}
                  {row.balanceEvidence && (
                    <p>Balance verification: {row.balanceEvidence}</p>
                  )}
                  {row.deliveryEvidence && (
                    <p>Delivery verification: {row.deliveryEvidence}</p>
                  )}
                  {row.deadline && (
                    <p>
                      Response deadline: {localDate(row.deadline)} (Nairobi)
                    </p>
                  )}
                  {row.dispute && (
                    <p>
                      Dispute on items{' '}
                      {row.dispute.itemIndexes
                        .map((index) => index + 1)
                        .join(', ')}
                      : {row.dispute.reason}
                    </p>
                  )}
                  {row.disputeReview && (
                    <p>Dispute review: {row.disputeReview}</p>
                  )}
                  {row.returnReason && <p>Returned: {row.returnReason}</p>}
                  <Photo id={row.id} />
                  {import.meta.env.DEV && import.meta.env['VITE_DEPOSIT_POSTING_UAT'] === 'true' && row.status === 'APPROVED' &&
                    (admin || finance || hasRole('TENANT')) &&
                    <DepositAccounting id={row.id} finance={finance} admin={admin} />}
                  <div className="flex flex-wrap gap-2">
                    {actions.map(([action, label]) => (
                      <button
                        type="button"
                        className={input}
                        key={action}
                        disabled={busy}
                        onClick={() => setDecision({ id: row.id, action })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {decision?.id === row.id && (
                    <form
                      key={decision.action}
                      className="grid gap-2 rounded border p-3"
                      onSubmit={apply}
                    >
                      <p>
                        {
                          actions.find(
                            ([action]) => action === decision.action,
                          )?.[1]
                        }
                      </p>
                      {decision.action === 'VERIFY_BALANCE' && (
                        <label>
                          Verified amount (KES){' '}
                          <input className={input} name="held" required />
                        </label>
                      )}
                      {['VERIFY_BALANCE', 'VERIFY_DELIVERY'].includes(
                        decision.action,
                      ) && (
                        <label>
                          Verification evidence reference{' '}
                          <input
                            className={input}
                            name="evidence"
                            minLength={3}
                            maxLength={2000}
                            required
                          />
                        </label>
                      )}
                      {['DISPUTE', 'RESOLVE', 'RETURN'].includes(
                        decision.action,
                      ) && (
                        <label>
                          Reason{' '}
                          <textarea
                            className={input}
                            name="reason"
                            minLength={3}
                            maxLength={2000}
                            required
                          />
                        </label>
                      )}
                      {decision.action === 'DISPUTE' && (
                        <fieldset className="grid gap-1">
                          <legend>Items in dispute</legend>
                          {row.items.map((item, index) => (
                            <label key={index}>
                              <input
                                type="checkbox"
                                name="item"
                                value={index}
                              />{' '}
                              {item.note}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      {decision.action === 'RESOLVE' && (
                        <label>
                          Outcome{' '}
                          <select className={input} name="outcome">
                            <option value="uphold">
                              Keep the disputed items
                            </option>
                            <option value="return">
                              Return the statement for revision
                            </option>
                          </select>
                        </label>
                      )}
                      <div className="flex gap-2">
                        <button className={input} disabled={busy}>
                          Confirm
                        </button>
                        <button
                          type="button"
                          className={input}
                          disabled={busy}
                          onClick={() => setDecision(undefined)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </article>
          );
        })
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={input}
          disabled={page === 1 || !loaded}
          onClick={() => setPage((value) => value - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className={input}
          disabled={!hasMore || !loaded}
          onClick={() => setPage((value) => value + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
