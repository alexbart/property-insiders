import { handoverUiEnabled } from '@/features/inspections/InspectionHandoversPage';
import { refreshWorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { AgreementSigning } from './AgreementSigning';

type Agreement = {
  id: string; title: string; version: string; kind: 'TENANT' | 'LANDLORD';
  sha256: string; relationship: string; acknowledgedAt: string | null;
};
type RegisterAssignment = Agreement & { effectiveOn: string };
type Version = {
  id: string; title: string; version: string; kind: 'TENANT' | 'LANDLORD';
  sha256: string; publishedAt: string | null; withdrawnAt: string | null;
};
type Page<T> = { items: T[]; next: string | null };
type AgreementStatus = { enabled: boolean; signingEnabled?: boolean };
const field = 'rounded border border-gray-400 bg-white px-3 py-2';
const button = 'rounded border px-3 py-2 font-medium text-primary-700 disabled:opacity-50';
const panel = 'space-y-3 rounded-lg border p-4';
const reportError = 'The agreement request could not be completed. Reload and try again.';
const dateOnly = new Intl.DateTimeFormat('en-KE', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const nairobiTimestamp = new Intl.DateTimeFormat('en-KE', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Nairobi',
});

async function download(path: string) {
  const { data } = await apiClient.get<Blob>(path, { responseType: 'blob' });
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'agreement.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openAssignedPdf(assignment: string) {
  const preview = window.open('about:blank', '_blank');
  if (!preview) throw new Error('Allow pop-ups for this site to open the agreement preview.');
  preview.opener = null;
  try {
    const { data } = await apiClient.get<Blob>('/agreements/admin/assignments/' + encodeURIComponent(assignment) + '/document', {
      responseType: 'blob',
    });
    if (preview.closed) return;
    const url = URL.createObjectURL(data);
    preview.location.replace(url);
    const monitor = window.setInterval(() => {
      if (!preview.closed) return;
      window.clearInterval(monitor);
      URL.revokeObjectURL(url);
    }, 1000);
  } catch (failure) {
    preview.close();
    throw failure;
  }
}

export function AgreementGate(): JSX.Element {
  const { hasRole, user } = useAuth();
  const { pathname, key: locationKey } = useLocation();
  const portalUser = !hasRole('ADMIN') && (hasRole('TENANT') || hasRole('LANDLORD'));
  const exempt = pathname === '/agreements' || pathname === '/help';
  const [check, setCheck] = useState<{ key: string; pending: boolean }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const key = user?.id + ':' + locationKey + ':' + retry;
  useEffect(() => {
    if (!portalUser || exempt) return;
    let active = true;
    setError('');
    void apiClient.get<{ pending: boolean }>('/agreements/status')
      .then(({ data }) => { if (active) setCheck({ key, pending: data.pending }); })
      .catch(() => { if (active) setError(reportError); });
    return () => { active = false; };
  }, [portalUser, exempt, key]);
  if (!portalUser || exempt) return <Outlet />;
  if (error) return <div role="alert">{error} <button className={button} onClick={() => setRetry((n) => n + 1)}>Retry</button> <Link to="/help">Help</Link></div>;
  if (check?.key !== key) return <p role="status">Checking agreements…</p>;
  return check.pending ? <Navigate to="/agreements" replace /> : <Outlet />;
}

export function AgreementsPage(): JSX.Element {
  const { hasRole } = useAuth();
  const [page, setPage] = useState<Page<Agreement>>();
  const [canUseSigning, setCanUseSigning] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(after?: string) {
    const status = await apiClient.get<AgreementStatus>('/agreements/status');
    setCanUseSigning(Boolean(status.data.signingEnabled));
    if (!status.data.enabled) { setPage({ items: [], next: null }); return; }
    const { data } = await apiClient.get<Page<Agreement>>('/agreements', { params: after ? { after } : {} });
    setPage((current) => after && current ? { ...data, items: [...current.items, ...data.items] } : data);
  }
  useEffect(() => { void load().catch(() => setError(reportError)); }, []);
  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await operation(); } catch { setError(reportError); } finally { setBusy(false); }
  }
  return <main className="space-y-4">
    <h1 className="text-2xl font-bold">Agreements to review</h1>
    {handoverUiEnabled && hasRole('TENANT') && <Link className="underline" to="/inspection-handovers">Annex 1 handovers</Link>}
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Loading agreements…</p>}
    {page?.items.map((item) => <section key={item.id} className={panel}>
      <h2 className="font-semibold">{item.title}</h2>
      <p>{item.relationship} · Version {item.version}</p>
      <button type="button" className={button} disabled={busy} onClick={() => void act(async () => {
        await download('/agreements/' + item.id + '/document');
        setOpened((current) => [...current, item.id]);
      })}>Download agreement PDF</button>
      {item.acknowledgedAt ? <p>Acknowledged</p> : <div className="space-y-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={!opened.includes(item.id) || busy} checked={checked.includes(item.id)}
            onChange={(event) => setChecked((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
          I acknowledge that I have read this version of the agreement.
        </label>
        <button type="button" className={button} disabled={!checked.includes(item.id) || busy} onClick={() => void act(async () => {
          await apiClient.post('/agreements/' + item.id + '/acknowledge', { sha256: item.sha256, read: true });
          refreshWorkflowNotifications();
          await load();
        })}>Record acknowledgement</button>
      </div>}
    </section>)}
    {page?.next && <button type="button" className={button} disabled={busy} onClick={() => void act(() => load(page.next!))}>More agreements</button>}
    {page && !page.next && !page.items.some((item) => !item.acknowledgedAt) && <Link className={button} to="/dashboard">Continue to dashboard</Link>}
    {canUseSigning && <AgreementSigning />}
    <Link className="underline" to="/help">Get help</Link>
  </main>;
}

export function AgreementAdministrationPage(): JSX.Element {
  const [versions, setVersions] = useState<Page<Version>>();
  const [assignments, setAssignments] = useState<Page<RegisterAssignment>>();
  const [type, setType] = useState<'TENANT' | 'LANDLORD'>('TENANT');
  const [available, setAvailable] = useState<boolean>();
  const [canUseSigning, setCanUseSigning] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    const status = await apiClient.get<AgreementStatus>('/agreements/status');
    setCanUseSigning(Boolean(status.data.signingEnabled));
    setAvailable(status.data.enabled);
    if (!status.data.enabled) return;
    const [v, a] = await Promise.all([apiClient.get<Page<Version>>('/agreements/admin/versions'), apiClient.get<Page<RegisterAssignment>>('/agreements/admin/assignments')]);
    setVersions(v.data);
    setAssignments(a.data);
  }
  useEffect(() => { void load().catch(() => setError(reportError)); }, []);
  async function submit(event: FormEvent<HTMLFormElement>, action: (fields: FormData) => Promise<unknown>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    try { await action(new FormData(form)); form.reset(); await load(); }
    catch (failure) {
      const response = failure as { response?: { data?: { error?: { message?: string } } } };
      setError(response.response?.data?.error?.message ?? reportError);
    } finally { setBusy(false); }
  }
  return <main className="space-y-4">
    <h1 className="text-2xl font-bold">Agreement administration</h1>
    {error && <p role="alert">{error}</p>}
    {available === false && <p>Agreement acknowledgements are disabled.</p>}
    {available && <>
      <form className={panel} onSubmit={(event) => void submit(event, async (fields) => {
        const file = fields.get('pdf');
        if (!(file instanceof File) || !file.size || file.size > 2097152) throw new Error('Choose a PDF up to 2 MB');
        const params = Object.fromEntries(['kind', 'title', 'version', 'approvalReference'].map((key) => [key, fields.get(key)]));
        await apiClient.post('/agreements/admin/versions', file, { params, headers: { 'Content-Type': 'application/pdf' } });
      })}>
        <h2 className="font-semibold">Upload draft</h2>
        <label className="block">Agreement type <select className={field} name="kind"><option value="TENANT">Tenant</option><option value="LANDLORD">Landlord</option></select></label>
        <label className="block">Title <input className={field} name="title" required maxLength={160} /></label>
        <label className="block">Version <input className={field} name="version" required maxLength={160} /></label>
        <label className="block">Approval reference <input className={field} name="approvalReference" required maxLength={160} /></label>
        <label className="block">Agreement PDF <input className={field} name="pdf" type="file" accept="application/pdf" required /></label>
        <button className={button} disabled={busy}>Save draft</button>
      </form>
      <section className={panel}><h2 className="font-semibold">Document versions</h2>
        {versions?.items.map((item) => <div key={item.id} className={panel}>
          <p>{item.title} · {item.version} · {item.withdrawnAt ? 'Withdrawn' : item.publishedAt ? 'Published' : 'Draft'}</p>
          <button className={button} type="button" onClick={() => void download('/agreements/admin/versions/' + item.id + '/document').catch(() => setError(reportError))}>Download PDF</button>
          {!item.withdrawnAt && <form className="flex flex-wrap gap-2" onSubmit={(event) => void submit(event, (fields) =>
            apiClient.post('/agreements/admin/versions/' + item.id + (item.publishedAt ? '/withdraw' : '/publish'),
              item.publishedAt ? { reason: fields.get('reference') } : { scanReference: fields.get('reference') }))}>
            <label>{item.publishedAt ? 'Withdrawal reason' : 'Malware scan evidence reference'} <input className={field} name="reference" required maxLength={160} /></label>
            <button className={button} disabled={busy}>{item.publishedAt ? 'Withdraw' : 'Publish exact version'}</button>
          </form>}
        </div>)}
        {versions?.next && <button type="button" className={button} onClick={() => {
          void apiClient.get<Page<Version>>('/agreements/admin/versions', { params: { after: versions.next } })
            .then(({ data }) => setVersions({ ...data, items: [...versions.items, ...data.items] })).catch(() => setError(reportError));
        }}>More versions</button>}
      </section>
      <form className={panel} onSubmit={(event) => void submit(event, (fields) => apiClient.post('/agreements/admin/assignments', {
        kind: type, versionId: fields.get('versionId'), effectiveOn: fields.get('effectiveOn'),
        ...(type === 'TENANT' ? { leaseId: fields.get('leaseId') } : { ownershipId: fields.get('ownershipId'), contractReference: fields.get('contractReference') }),
      }))}>
        <h2 className="font-semibold">Assign a published version</h2>
        <label className="block">Recipient type <select className={field} value={type} onChange={(event) => setType(event.target.value === 'LANDLORD' ? 'LANDLORD' : 'TENANT')}><option value="TENANT">Tenant</option><option value="LANDLORD">Landlord</option></select></label>
        <label className="block">Published version <select key={type} className={field} name="versionId" required><option value="">Choose a version</option>
          {versions?.items.filter((item) => item.kind === type && item.publishedAt && !item.withdrawnAt).map((item) => <option key={item.id} value={item.id}>{item.title} · {item.version}</option>)}</select></label>
        {type === 'TENANT' ? <label key={type} className="block">Lease ID <input className={field} name="leaseId" required /></label> : <div key={type} className="space-y-2">
          <label className="block">Verified ownership record ID <input className={field} name="ownershipId" required /></label>
          <label className="block">Management contract reference <input className={field} name="contractReference" required maxLength={160} /></label>
        </div>}
        <label className="block">Effective date (Nairobi) <input className={field} type="date" name="effectiveOn" required /></label>
        <button className={button} disabled={busy}>Assign version</button>
      </form>
      {canUseSigning && <AgreementSigning administration={{
        assignments: assignments?.items ?? [],
        versions: versions?.items.filter(item => item.publishedAt && !item.withdrawnAt) ?? [],
      }} />}
      <section className={panel} aria-labelledby="agreement-register-heading">
        <h2 id="agreement-register-heading" className="font-semibold">Acknowledgement register</h2>
        <p className="text-sm text-gray-600">Dates and times shown in Nairobi time.</p>
        {assignments?.items.length === 0 && <p className="text-sm text-gray-600">No agreement assignments yet.</p>}
        {!!assignments?.items.length && (
          <div className="overflow-x-auto rounded-lg border focus-ring" role="region" aria-label="Agreement assignments" tabIndex={0}>
            <table className="w-full min-w-[55rem] text-left text-sm">
              <caption className="sr-only">Agreement assignments and acknowledgement status</caption>
              <thead className="border-b bg-gray-50 text-gray-700">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Agreement</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Relationship</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Effective date</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Acknowledged at</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Preview</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {assignments.items.map((item) => (
                  <tr key={item.id} className="align-top">
                    <th scope="row" className="px-4 py-3 font-medium">
                      {item.title}
                      <span className="mt-1 block break-words text-xs font-normal text-gray-600">{item.version}</span>
                    </th>
                    <td className="px-4 py-3">
                      <span className="block text-xs text-gray-600">{item.kind === 'TENANT' ? 'Tenant' : 'Landlord'}</span>
                      <span className="break-words">{item.relationship}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {item.effectiveOn
                        ? <time dateTime={item.effectiveOn}>{dateOnly.format(new Date(item.effectiveOn))}</time>
                        : <span aria-label="Effective date unavailable">—</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {item.acknowledgedAt
                        ? <time dateTime={item.acknowledgedAt}>{nairobiTimestamp.format(new Date(item.acknowledgedAt))}</time>
                        : <span aria-label="Acknowledgement pending">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <Badge size="sm" variant={item.acknowledgedAt ? 'success' : 'warning'} className="whitespace-nowrap">
                        {item.acknowledgedAt ? 'Acknowledged' : 'Awaiting acknowledgement'}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <button className="text-primary-700 underline" type="button"
                        aria-label={`Open ${item.title}, version ${item.version}, in a new tab`}
                        onClick={() => {
                          setError('');
                          void openAssignedPdf(item.id).catch((failure: unknown) =>
                            setError(failure instanceof Error && failure.message.startsWith('Allow pop-ups')
                              ? failure.message : 'The agreement preview could not be opened.'));
                        }}>Open PDF</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {assignments?.next && <button type="button" className={button} onClick={() => {
          void apiClient.get<Page<RegisterAssignment>>('/agreements/admin/assignments', { params: { after: assignments.next } })
            .then(({ data }) => setAssignments({ ...data, items: [...assignments.items, ...data.items] })).catch(() => setError(reportError));
        }}>More assignments</button>}
      </section>
    </>}
  </main>;
}
