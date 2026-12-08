import { useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '@/lib/api';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';

type Kind = 'TENANT_ONBOARDING' | 'LANDLORD_ONBOARDING' | 'VENDOR_ONBOARDING' | 'FINANCIAL_REQUISITION';
type Decision = 'APPROVED' | 'RETURNED' | 'REJECTED';
type Property = { id: string; name: string; reference: string };
type Summary = {
  id: string; title: string; kind: Kind; status: string; revision: number; version: number;
  property: Property; requester: { fullName: string | null; email: string };
};
type Attachment = { id: string; filename: string; size: number; revision: number };
type Payload = { kind: Kind; data: Record<string, string> };
type Detail = Summary & {
  payload: Payload | null;
  canApply: boolean;
  application: { entityId: string } | null;
  details: string; canEdit: boolean; canReview: boolean; attachments: Attachment[];
  submissions: Array<{ revision: number; title: string; details: string; payload: Payload | null }>;
  events: Array<{ id: string; action: string; revision: number; comment: string | null; occurredAt: string; actor: { fullName: string | null } }>;
};
type Page = { items: Summary[]; next: string | null };

const kinds: Record<Kind, string> = {
  TENANT_ONBOARDING: 'Tenant onboarding',
  LANDLORD_ONBOARDING: 'Landlord onboarding',
  VENDOR_ONBOARDING: 'Vendor onboarding',
  FINANCIAL_REQUISITION: 'Financial requisition',
};
const actions: Record<Decision, string> = { APPROVED: 'Approve', RETURNED: 'Return for revision', REJECTED: 'Reject' };
const field = 'w-full rounded border border-slate-300 px-3 py-2';
const panel = 'space-y-3 rounded-lg border border-slate-200 p-4';
const labelFor = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : 'The request could not be completed.';
const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];

const payloadFields: Record<Kind, Array<[string, string]>> = {
  TENANT_ONBOARDING: [['firstName', 'First name'], ['lastName', 'Last name'], ['phoneNumber', 'Phone number'], ['email', 'Email (optional)']],
  LANDLORD_ONBOARDING: [['type', 'Landlord type'], ['name', 'Landlord name'], ['identification', 'Identification (individual)'], ['registrationNo', 'Registration number (corporate)'], ['email', 'Email (optional)']],
  VENDOR_ONBOARDING: [['type', 'Vendor type'], ['displayName', 'Vendor name'], ['email', 'Email (optional)']],
  FINANCIAL_REQUISITION: [['amountKes', 'Amount (KES)'], ['purpose', 'Purpose']],
};

function RequestFields({ kind, values, update }: { kind: Kind; values: Record<string, string>; update: (next: Record<string, string>) => void }): JSX.Element {
  return <fieldset className="space-y-2">
    <legend>Request information</legend>
    {payloadFields[kind].map(([key, label]) => <label key={key} className="block">{label}
      {key === 'type' ? <select className={field} value={values[key] ?? ''} required onChange={(event) => update({ ...values, [key]: event.target.value })}>
        <option value="">Select a type</option>
        {(kind === 'LANDLORD_ONBOARDING' ? ['INDIVIDUAL', 'CORPORATE'] : ['INDIVIDUAL', 'ORGANISATION']).map((type) =>
          <option key={type} value={type}>{labelFor(type)}</option>)}
      </select> : <input className={field} value={values[key] ?? ''} maxLength={key === 'purpose' ? 500 : 255}
        required={key === 'identification' ? values['type'] === 'INDIVIDUAL' : key === 'registrationNo' ? values['type'] === 'CORPORATE' : key !== 'email'}
        onChange={(event) => update({ ...values, [key]: event.target.value })} />}
    </label>)}
  </fieldset>;
}

function PayloadSummary({ payload }: { payload: Payload }): JSX.Element {
  return <dl className="space-y-1">
    {payloadFields[payload.kind].map(([key, label]) => payload.data[key] && <div key={key} className="flex gap-2">
      <dt className="font-medium">{label}</dt><dd className="break-words">{payload.data[key]}</dd>
    </div>)}
  </dl>;
}

function buildPayload(kind: Kind, values: Record<string, string>): Payload {
  return { kind, data: Object.fromEntries(payloadFields[kind].flatMap(([key]) => values[key]?.trim() ? [[key, values[key].trim()]] : [])) };
}

function NewRequest({ admin, onCreated }: { admin: boolean; onCreated: (id: string) => Promise<void> }): JSX.Element {
  const [properties, setProperties] = useState<Property[]>([]);
  const [search, setSearch] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [kind, setKind] = useState<Kind>('TENANT_ONBOARDING');
  const [values, setValues] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function findProperties(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const params = { search: search.trim() };
      const result = admin
        ? (await apiClient.get<{ properties: Property[] }>('/admin/officer-scope/targets', { params })).data.properties
        : (await apiClient.get<{ items: Property[] }>('/officer/properties', { params })).data.items;
      setProperties(result);
      setPropertyId('');
      if (!result.length) setError('No properties match that search within your access.');
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post<Summary>('/approvals', { propertyId, kind, title, details, payload: buildPayload(kind, values) });
      setTitle('');
      setDetails('');
      setValues({});
      await onCreated(data.id);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <section className={panel}>
    <h2 className="font-semibold">New approval request</h2>
    {error && <Alert variant="danger">{error}</Alert>}
    <form className="flex items-end gap-2" onSubmit={(event) => void findProperties(event)}>
      <label className="flex-1">Property name or reference
        <input className={field} maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <Button type="submit" variant="outline" disabled={busy}>Find properties</Button>
    </form>
    <form className="space-y-3" onSubmit={(event) => void create(event)}>
      <label className="block">Property<select required className={field} value={propertyId} onChange={(event) => setPropertyId(event.target.value)}>
        <option value="">Select a property</option>
        {properties.map((property) => <option key={property.id} value={property.id}>{property.reference} · {property.name}</option>)}
      </select></label>
      <label className="block">Request type<select className={field} value={kind} onChange={(event) => { setKind(event.target.value as Kind); setValues({}); }}>
        {Object.entries(kinds).map(([value, description]) => <option key={value} value={value}>{description}</option>)}
      </select></label>
      <label className="block">Title<input required className={field} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block">Details<textarea required className={field} maxLength={4000} value={details} onChange={(event) => setDetails(event.target.value)} /></label>
      <RequestFields kind={kind} values={values} update={setValues} />
      <Button type="submit" disabled={busy || !propertyId}>Create draft</Button>
    </form>
  </section>;
}

function RequestDetail({ request, refresh }: { request: Detail; refresh: () => Promise<void> }): JSX.Element {
  const [title, setTitle] = useState(request.title);
  const [details, setDetails] = useState(request.details);
  const [values, setValues] = useState(request.payload?.data ?? {});
  const [file, setFile] = useState<File | null>(null);
  const [decision, setDecision] = useState<Decision>('APPROVED');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = '/approvals/' + request.id;
  const { version } = request;

  function act(operation: () => Promise<unknown>): void {
    setBusy(true);
    setError('');
    void operation().then(refresh).catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
  }

  function upload(event: FormEvent): void {
    event.preventDefault();
    if (!file || !allowedTypes.includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError('Select a PDF, JPG or PNG up to 2 MB.');
      return;
    }
    act(() => apiClient.post(endpoint + '/attachments', file, {
      params: { filename: file.name, version }, headers: { 'Content-Type': file.type },
    }));
  }

  async function download(attachment: Attachment): Promise<void> {
    setError('');
    try {
      const { data } = await apiClient.get<Blob>(endpoint + '/attachments/' + attachment.id, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = attachment.filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(errorMessage(cause)); }
  }

  const structuredChanged = JSON.stringify(values) !== JSON.stringify(request.payload?.data ?? {});
  const unsaved = request.title !== title || request.details !== details || structuredChanged;
  return <article className={panel}>
    <header>
      <h2 className="text-xl font-semibold">{request.title}</h2>
      <p>{kinds[request.kind]} · {labelFor(request.status)} · Revision {request.revision}</p>
      <p>{request.property.reference} · {request.property.name} · {request.requester.fullName || request.requester.email}</p>
    </header>
    {error && <Alert variant="danger">{error}</Alert>}
    {request.canEdit ? <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      act(() => apiClient.patch(endpoint, { title, details, version, ...(structuredChanged ? { payload: buildPayload(request.kind, values) } : {}) }));
    }}>
      <label className="block">Draft title<input required className={field} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block">Draft details<textarea required className={field} maxLength={4000} value={details} onChange={(event) => setDetails(event.target.value)} /></label>
      <RequestFields kind={request.kind} values={values} update={setValues} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" disabled={busy || !unsaved}>Save draft</Button>
        <Button type="button" disabled={busy || unsaved} onClick={() => act(() => apiClient.post(endpoint + '/submit', { version }))}>Submit for review</Button>
      </div>
    </form> : <p className="whitespace-pre-wrap break-words">{request.details}</p>}
    {request.canApply && <section className="space-y-2">
      {request.submissions.find((item) => item.revision === request.revision)?.payload &&
        <PayloadSummary payload={request.submissions.find((item) => item.revision === request.revision)!.payload!} />}
      <p>Apply this approval to create the onboarding record from the approved revision.</p>
      <Button type="button" disabled={busy} onClick={() => act(() => apiClient.post(endpoint + '/apply', { version }))}>Apply approval</Button>
    </section>}
    {request.application && <p>Applied · Record {request.application.entityId}</p>}
    {request.kind === 'FINANCIAL_REQUISITION' && request.status === 'APPROVED' && request.payload &&
      <p>Requisition approved. No payment or ledger entry was created.</p>}
    <section className="space-y-2">
      <h3 className="font-semibold">Attachments</h3>
      {request.attachments.length === 0 && <p>No supporting documents attached.</p>}
      <ul className="space-y-2">
        {request.attachments.map((attachment) => <li key={attachment.id} className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void download(attachment)}>{attachment.filename}</Button>
          <span className="text-sm">Revision {attachment.revision} · {Math.ceil(attachment.size / 1024)} KB</span>
          {request.canEdit && attachment.revision === request.revision &&
            <Button type="button" variant="ghost" disabled={busy || unsaved} onClick={() =>
              act(() => apiClient.delete(endpoint + '/attachments/' + attachment.id, { params: { version } }))}>
              Remove
            </Button>}
        </li>)}
      </ul>
      {request.canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={upload}>
        <label className="block">Supporting document (PDF, JPG or PNG up to 2 MB)
          <input className={field} type="file" accept="application/pdf,image/jpeg,image/png"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <Button type="submit" variant="outline" disabled={busy || !file || unsaved}>Attach file</Button>
      </form>}
    </section>
    {request.canReview && <form className="space-y-3 border-t pt-4" onSubmit={(event) => {
      event.preventDefault();
      act(async () => {
        await apiClient.post(endpoint + '/decision', { version, decision, comment });
        window.dispatchEvent(new Event('approval-inbox-changed'));
      });
    }}>
      <h3 className="font-semibold">Record decision</h3>
      <p>Review the submitted revision below before recording your decision.</p>
      <label className="block">Decision<select className={field} value={decision} onChange={(event) => setDecision(event.target.value as Decision)}>
        {Object.entries(actions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="block">Review comment<textarea className={field} required maxLength={500} value={comment} onChange={(event) => setComment(event.target.value)} /></label>
      <Button type="submit" disabled={busy}>Save decision</Button>
    </form>}
    {request.submissions.length > 0 && <section className="space-y-2">
      <h3 className="font-semibold">Submitted revisions</h3>
      {request.submissions.map((item) => <details key={item.revision} className="rounded border px-3 py-2">
        <summary>Revision {item.revision} · {item.title}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{item.details}</p>
        {item.payload && <PayloadSummary payload={item.payload} />}
      </details>)}
    </section>}
    <section className="space-y-2">
      <h3 className="font-semibold">Activity</h3>
      <ol className="space-y-2">
        {request.events.map((item) => <li key={item.id}>
          <p className="capitalize">{labelFor(item.action)} · Revision {item.revision}</p>
          <p className="text-sm">{item.actor.fullName || 'User'} · {new Date(item.occurredAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}</p>
          {item.comment && <p className="whitespace-pre-wrap break-words">{item.comment}</p>}
        </li>)}
      </ol>
    </section>
  </article>;
}

export function ApprovalsPage(): JSX.Element {
  const { hasRole, hasPermission } = useAuth();
  const admin = hasRole('ADMIN') && hasPermission('system:admin');
  const allowed = admin || (hasRole('OPERATIONS_OFFICER') && hasPermission('officer-approval:request'));
  const [view, setView] = useState<'mine' | 'inbox' | 'history'>(admin ? 'inbox' : 'mine');
  const [list, setList] = useState<Page>({ items: [], next: null });
  const [selected, setSelected] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setList({ items: [], next: null });
    setLoading(true);
    setError('');
    void apiClient.get<Page>('/approvals', { params: { view } })
      .then(({ data }) => { if (active) setList(data); })
      .catch((cause: unknown) => { if (active) setError(errorMessage(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [allowed, view]);

  async function open(id: string): Promise<void> {
    const { data } = await apiClient.get<Detail>('/approvals/' + id);
    setSelected(data);
  }

  async function refresh(id: string): Promise<void> {
    await open(id);
    const { data } = await apiClient.get<Page>('/approvals', { params: { view } });
    setList(data);
  }

  async function more(): Promise<void> {
    const { data } = await apiClient.get<Page>('/approvals', { params: { view, after: list.next } });
    setList((previous) => ({ items: [...previous.items, ...data.items], next: data.next }));
  }

  if (!allowed) return <Alert variant="danger">Approval workflow access required.</Alert>;
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Approvals</h1>
    <div className="flex gap-2" aria-label="Approval views">
      {admin && <Button type="button" variant={view === 'inbox' ? 'primary' : 'outline'} onClick={() => { setSelected(null); setView('inbox'); }}>Review inbox</Button>}
      {admin && <Button type="button" variant={view === 'history' ? 'primary' : 'outline'} onClick={() => { setSelected(null); setView('history'); }}>Review history</Button>}
      <Button type="button" variant={view === 'mine' ? 'primary' : 'outline'} onClick={() => { setSelected(null); setView('mine'); }}>My requests</Button>
    </div>
    {error && <Alert variant="danger">{error}</Alert>}
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        {view === 'mine' && <NewRequest admin={admin} onCreated={refresh} />}
        <section className={panel}>
          <h2 className="font-semibold">{view === 'inbox' ? 'Awaiting review' : view === 'history' ? 'Decided requests' : 'My approval requests'}</h2>
          {loading ? <p role="status">Loading requests...</p> : !list.items.length && <p>No requests to display.</p>}
          <ul className="divide-y">
            {list.items.map((item) => <li key={item.id} className="py-2">
              <Button type="button" variant="ghost" onClick={() => {
                setError('');
                void open(item.id).catch((cause: unknown) => { setSelected(null); setError(errorMessage(cause)); });
              }}>{item.title}</Button>
              <p className="text-sm">{item.property.name} · {item.requester.fullName || item.requester.email} · {labelFor(item.status)}</p>
            </li>)}
          </ul>
          {list.next && <Button type="button" variant="outline" onClick={() => void more().catch((cause: unknown) => setError(errorMessage(cause)))}>Load older requests</Button>}
        </section>
      </div>
      {selected && <RequestDetail key={selected.id + ':' + selected.version} request={selected} refresh={() => refresh(selected.id)} />}
    </div>
  </div>;
}
