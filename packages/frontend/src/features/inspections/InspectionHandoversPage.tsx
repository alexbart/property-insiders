import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { useSearchParams } from 'react-router-dom';
import { EntitySelector, type EntityOption } from '@/components/ui/EntitySelector';
import { refreshWorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';
import { SignaturePad } from '@/features/agreements/AgreementSigning';
import { apiClient } from '@/lib/api';

export const handoverUiEnabled = import.meta.env['VITE_HANDOVER_UAT_ENABLED'] === 'true' &&
  (import.meta.env.DEV || import.meta.env.VITE_HOSTED_UAT === 'true');

const base = '/inspection-handovers';
const field = 'block rounded border px-3 py-2 dark:bg-slate-900';
const button = 'rounded border px-3 py-2 disabled:opacity-50';
type Finding = { key: string; label: string; condition: string; summary: string };
type Payment = { amountMinor: number; paidOn: string; reference: string };
type Handover = {
  id: string; kind: string; version: number; current: boolean;
  lease: string; property: string; unit: string; tenant: string; handoverOn: string;
  findings: Finding[]; moveIn: Finding[] | null; correction: string | null;
  deposit: Payment | null; goodwill: (Payment & { payer: string; payee: string }) | null;
  issuedHash: string | null; signedHash: string | null;
  acknowledgement: { response: string; itemKeys: string[]; comment?: string } | null;
  acknowledgedAt: string | null; tenantSignedAt: string | null; completedAt: string | null;
  custodyVerified: boolean; actions: string[];
};
type Page = { items: Handover[]; next: string | null };
const formatTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short',
});

function money(amountMinor: number) {
  return 'KES ' + (amountMinor / 100).toFixed(2);
}
function message(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? error.response?.data?.error?.message ?? 'The handover request failed.'
    : error instanceof Error ? error.message : 'The handover request failed.';
}
function reference(values: FormData, name: string) {
  const value = String(values.get(name + 'Amount') ?? '').trim();
  if (!value) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) throw new Error('Enter a valid KES amount.');
  return {
    amountMinor: Math.round(Number(value) * 100),
    paidOn: values.get(name + 'Date'),
    reference: values.get(name + 'Reference'),
  };
}
function ReferenceInputs({ label, name }: { label: string; name: string }) {
  const [selected, setSelected] = useState(false);
  return <fieldset className="space-y-2 rounded border p-3">
    <legend>{label}</legend>
    <label><input type="checkbox" checked={selected} onChange={(event) => setSelected(event.target.checked)} /> Record {label.toLowerCase()} reference</label>
    {selected && <>
      <label className="block">{label} amount (KES)<input className={field} name={name + 'Amount'} inputMode="decimal" required /></label>
      <label className="block">{label} paid on<input className={field} name={name + 'Date'} type="date" required /></label>
      <label className="block">{label} evidence reference<input className={field} name={name + 'Reference'} required minLength={3} maxLength={1000} /></label>
      {name === 'goodwill' && <>
        <label className="block">Goodwill payer<input className={field} name="payer" required minLength={3} maxLength={1000} /></label>
        <label className="block">Goodwill payee<input className={field} name="payee" required minLength={3} maxLength={1000} /></label>
      </>}
    </>}
  </fieldset>;
}

function Preparation({ inspectionId, run, busy }: {
  inspectionId: string; busy: boolean; run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const findLeases = useCallback(async (q: string) => {
    const { data } = await apiClient.get<{options: EntityOption[]}>(base + '/lease-options', {
      params: { inspectionId, q },
    });
    return data.options;
  }, [inspectionId]);
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run(async () => {
      const deposit = reference(values,'deposit'), goodwill = reference(values,'goodwill');
      await apiClient.post(base, {
        inspectionId, leaseReference: values.get('leaseReference'), kind: values.get('kind'),
        deposit, goodwill: goodwill && { ...goodwill, payer: values.get('payer'), payee: values.get('payee') },
        ...(values.get('correction') ? { correction: values.get('correction') } : {}),
      });
    });
  }
  return <form onSubmit={prepare} className="space-y-3 rounded border p-4">
    <h2 className="font-semibold">Prepare handover from finalised inspection</h2>
    <EntitySelector name="leaseReference" label="Lease" preload search={findLeases} required controlClass={field} />
    <label className="block">Handover type<select name="kind" className={field}><option value="MOVE_IN">Move-in</option><option value="MOVE_OUT">Move-out</option></select></label>
    <ReferenceInputs name="deposit" label="Deposit" />
    <ReferenceInputs name="goodwill" label="Goodwill" />
    <label className="block">Correction or concern resolution (for a replacement version)<textarea className={field} name="correction" maxLength={1000} /></label>
    <button className={button} disabled={busy}>Prepare handover</button>
  </form>;
}

function HandoverCard({ row, busy, run }: {
  row: Handover; busy: boolean; run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [opened, setOpened] = useState(false);
  const [reply, setReply] = useState('AGREE');
  const [strokes, setStrokes] = useState<Array<Array<[number, number]>>>([]);
  const [consent, setConsent] = useState(false);
  const action = (kind: string, rest: object = {}) => run(() => apiClient.post(base + '/' + row.id + '/actions', { action: kind, ...rest }));
  async function download(signed: boolean) {
    const { data } = await apiClient.get<Blob>(base + '/' + row.id + '/document', {
      params: { copy: signed ? 'signed' : 'issued' }, responseType: 'blob',
    });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = signed ? 'annex-1-signed.pdf' : 'annex-1-issued.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (!signed) setOpened(true);
  }
  const sign = row.actions.includes('SIGN_TENANT') ? 'SIGN_TENANT' : row.actions.includes('SIGN_AGENCY') ? 'SIGN_AGENCY' : null;
  return <article className="space-y-3 rounded border p-4">
    <h2 className="font-semibold">{row.lease} · {row.kind === 'MOVE_IN' ? 'Move-in' : 'Move-out'} · v{row.version}</h2>
    <p>{row.property} · {row.unit} · {row.tenant} · {row.handoverOn}</p>
    <p>{row.completedAt ? 'Signed and finalised' : !row.current ? 'Historical version' : row.issuedHash ? 'Issued' : 'Draft'}</p>
    {row.correction && <p>Correction: {row.correction}</p>}
    <ul className="list-disc pl-5">
      {row.findings.map((finding) => {
        const prior = row.moveIn?.find((item) => item.key === finding.key);
        return <li key={finding.key}>{finding.label} · {finding.condition.toLowerCase().replace(/_/g, ' ')} {finding.summary}
          {prior && <span className="block">At move-in: {prior.condition.toLowerCase().replace(/_/g, ' ')} {prior.summary}</span>}</li>;
      })}
    </ul>
    <dl>
      <dt>Deposit</dt><dd>{row.deposit ? money(row.deposit.amountMinor) + ' · ' + row.deposit.paidOn + ' · ' + row.deposit.reference : 'Unverified'}</dd>
      <dt>Goodwill</dt><dd>{row.goodwill ? money(row.goodwill.amountMinor) + ' · ' + row.goodwill.paidOn + ' · ' + row.goodwill.reference + ' · ' + row.goodwill.payer + ' to ' + row.goodwill.payee : 'Not applicable'}</dd>
      {(row.deposit || row.goodwill) && <><dt>Finance review</dt><dd>{row.custodyVerified ? 'Verified' : 'Pending'}</dd></>}
    </dl>
    {row.acknowledgedAt && <p>Received on {formatTime.format(new Date(row.acknowledgedAt))} EAT · {row.acknowledgement?.response === 'CONCERN' ? 'Concern recorded' : 'Condition agreed'}</p>}
    {row.acknowledgement?.comment && <p>{row.acknowledgement.comment}</p>}
    {row.tenantSignedAt && <p>Tenant signed {formatTime.format(new Date(row.tenantSignedAt))} EAT</p>}
    {row.issuedHash && <button className={button} disabled={busy} onClick={() => void run(() => download(false))}>Download issued PDF</button>}
    {row.signedHash && <button className={button} disabled={busy} onClick={() => void run(() => download(true))}>Download signed PDF</button>}
    {row.actions.includes('VERIFY_FUNDS') && <button className={button} disabled={busy} onClick={() => void action('VERIFY_FUNDS')}>Confirm verified references</button>}
    {row.actions.includes('ISSUE') && <button className={button} disabled={busy} onClick={() => void action('ISSUE')}>Issue handover to tenant</button>}
    {row.actions.includes('ACKNOWLEDGE') && <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void action('ACKNOWLEDGE', { hash: row.issuedHash, response: reply, itemKeys: form.getAll('itemKey'),
        ...(form.get('comment') ? { comment: form.get('comment') } : {}),
      });
    }}>
      <label className="block">Condition response<select className={field} value={reply} onChange={(event) => setReply(event.target.value)}>
        <option value="AGREE">I agree with the recorded condition</option>
        <option value="CONCERN">I have a concern</option>
      </select></label>
      {reply === 'CONCERN' && <>
        {row.findings.map((item) => <label key={item.key} className="block"><input type="checkbox" name="itemKey" value={item.key} /> {item.label}</label>)}
        <label className="block">Explain the concern<textarea className={field} name="comment" required minLength={3} maxLength={1000} /></label>
      </>}
      <button className={button} disabled={busy || !opened}>Acknowledge receipt</button>
    </form>}
    {sign && <div className="space-y-2">
      <SignaturePad onChange={setStrokes} />
      <label className="block"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I have reviewed and consent to sign this exact version.</label>
      <button className={button} disabled={busy || !opened || !consent || !strokes.length}
        onClick={() => void action(sign,{ hash: row.issuedHash, consent, strokes })}>{sign === 'SIGN_TENANT' ? 'Sign handover' : 'Countersign and finalise'}</button>
    </div>}
  </article>;
}

export function InspectionHandoversPage() {
  const [query] = useSearchParams();
  const inspectionId = query.get('inspection');
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (before?: string) => {
    const { data } = await apiClient.get<Page>(base, { params: before ? { before } : {} });
    setPage((current) => before && current ? { ...data, items: [...current.items, ...data.items] } : data);
  }, []);
  useEffect(() => {
    if (handoverUiEnabled) void load().catch((error: unknown) => setError(message(error)));
  }, [load]);
  async function run(operation: () => Promise<unknown>, reload = true) {
    setBusy(true);
    setError('');
    try {
      await operation();
      if (reload) await load();
      refreshWorkflowNotifications();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  if (!handoverUiEnabled) return <p>Inspection handovers are unavailable.</p>;
  return <main className="space-y-4">
    <h1 className="text-2xl font-semibold">Annex 1 inspection handovers</h1>
    {error && <p role="alert">{error}</p>}
    {inspectionId && <Preparation key={inspectionId} inspectionId={inspectionId} run={run} busy={busy} />}
    {!page && !error && <p role="status">Loading handovers…</p>}
    {page?.items.length === 0 && <p>No handovers available.</p>}
    {page?.items.map((row) => <HandoverCard key={row.id} row={row} busy={busy} run={run} />)}
    {page?.next && <button className={button} disabled={busy} onClick={() => void run(() => load(page.next ?? undefined), false)}>Load more</button>}
  </main>;
}
