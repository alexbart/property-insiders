import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { usePropertyOptions } from '@/features/properties/usePropertyOptions';

const categories = [
  'PLUMBING',
  'ELECTRICAL',
  'STRUCTURAL',
  'SECURITY',
  'OTHER',
];
const priorities = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const statuses = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'READY_FOR_WORK_ORDER',
];
type Item = {
  id: string;
  leaseId: string | null;
  origin?: 'TENANT' | 'INSPECTION';
  title: string;
  description?: string;
  property?: { name: string };
  status: string;
  revision: number;
  category: string;
  priority: string;
  propertyId: string;
  unitId: string | null;
  unit?: { reference: string } | null;
  createdAt?: string;
  contractors?: Array<{ displayName: string; phone: string }>;
};
type Event = {
  revision: number;
  status: string;
  reason?: string | null;
  tenantMessage: string | null;
  createdAt: string;
};
type Tenancy = { id: string; reference: string; unitReference: string };
const field = 'block w-full rounded border border-gray-300 p-2';
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const nairobiTime = new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi',
});
const cell = 'px-3 py-2';
const column = cell + ' font-semibold';

function NairobiTime({ value }: { value: string }) {
  return <time dateTime={value} className="whitespace-nowrap">{nairobiTime.format(new Date(value))}</time>;
}

export function MaintenancePage({ staff = false, readOnly = false, initialRecordId }: { staff?: boolean; readOnly?: boolean; initialRecordId?: string | null }) {
  const { hasPermission } = useAuth();
  const [params] = useSearchParams();
  const requestedRecord = initialRecordId ?? params.get('open');
  const root = readOnly ? '/property-maintenance' : staff ? '/admin/maintenance' : '/tenant/maintenance';
  const canTriage = staff && !readOnly && hasPermission('maintenance:triage');
  const [items, setItems] = useState<Item[]>([]);
  const [tenancies, setTenancies] = useState<Tenancy[]>([]);
  const [item, setItem] = useState<Item | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [nextRevision, setNextRevision] = useState<number | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [property, setProperty] = useState('');
  const properties = usePropertyOptions(staff && !readOnly);
  const propertyNames = new Map(properties.options.map(({ id, name, reference }) => [id, `${name} (${reference})`]));
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submission, setSubmission] = useState<{
    payload: string;
    key: string;
  }>();
  const query = {
    ...(status ? { status } : {}),
    ...(property ? { propertyId: property } : {}),
  };
  const showError = (failure: unknown) => {
    const data = isAxiosError<{ error?: { message?: string } }>(failure)
      ? failure.response?.data
      : undefined;
    setError(
      data?.error?.message ?? 'The action could not be completed. Try again.',
    );
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void Promise.all([
      apiClient.get<{ items: Item[]; nextCursor: string | null }>(
        root + '/requests',
        {
          params: {
            ...(status ? { status } : {}),
            ...(property ? { propertyId: property } : {}),
          },
        },
      ),
      staff
        ? Promise.resolve(null)
        : apiClient.get<{ items: Tenancy[] }>(root + '/eligible-tenancies'),
    ])
      .then(([list, eligible]) => {
        if (cancelled) return;
        setItems(list.data.items);
        setCursor(list.data.nextCursor);
        setTenancies(eligible?.data.items ?? []);
      })
      .catch((failure: unknown) => {
        if (!cancelled) showError(failure);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [root, staff, status, property, refresh]);

  async function loadHistory(id: string, afterRevision?: number) {
    const result = await apiClient.get<{
      items: Event[];
      nextRevision: number | null;
    }>(root + '/requests/' + id + '/history', { params: { afterRevision } });
    setEvents((previous) =>
      afterRevision === undefined
        ? result.data.items
        : [...previous, ...result.data.items],
    );
    setNextRevision(result.data.nextRevision);
  }

  async function open(id: string) {
    setItem(null);
    const result = await apiClient.get<Item>(root + '/requests/' + id);
    await loadHistory(id);
    setItem(result.data);
  }

  async function execute(task: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await task();
    } catch (failure) {
      showError(failure);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));
    const payload = JSON.stringify(input);
    const key =
      submission?.payload === payload ? submission.key : crypto.randomUUID();
    setSubmission({ payload, key });
    void execute(async () => {
      const result = await apiClient.post<Item>(root + '/requests', input, {
        headers: { 'Idempotency-Key': key },
      });
      form.reset();
      setSubmission(undefined);
      setRefresh((value) => value + 1);
      await open(result.data.id);
      setNotice('Request submitted.');
    });
  }

  function transition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const input = new FormData(event.currentTarget);
    const action = String(input.get('action'));
    const reason = String(input.get('reason') ?? '').trim();
    const tenantMessage = String(input.get('tenantMessage') ?? '').trim();
    if (action === 'reject' && !tenantMessage) {
      setError('Enter a tenant-facing explanation for this rejection.');
      return;
    }
    void execute(async () => {
      try {
        await apiClient.post(root + '/requests/' + item.id + '/' + action, {
          expectedRevision: item.revision,
          ...(reason ? { reason } : {}),
          ...(action === 'reject' ? { tenantMessage } : {}),
          ...(action === 'review'
            ? {
                category: input.get('category'),
                priority: input.get('priority'),
              }
            : {}),
        });
      } catch (failure) {
        if (isAxiosError(failure) && failure.response?.status === 409)
          await open(item.id);
        throw failure;
      }
      await open(item.id);
      setRefresh((value) => value + 1);
      setNotice('Request updated.');
    });
  }

  useEffect(() => {
    if (requestedRecord) void execute(() => open(requestedRecord));
  }, [requestedRecord]);

  const actions = !item
    ? []
    : staff
      ? !canTriage
        ? []
        : item.status === 'SUBMITTED'
          ? ['review']
          : item.status === 'UNDER_REVIEW'
            ? ['review', 'approve', 'reject']
            : item.status === 'APPROVED'
              ? ['ready']
              : []
      : ['SUBMITTED', 'UNDER_REVIEW'].includes(item.status) &&
          tenancies.some((lease) => lease.id === item.leaseId)
        ? ['cancel']
        : [];

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-2xl font-semibold">
        {readOnly ? 'Property maintenance' : staff ? 'Maintenance triage' : 'My maintenance requests'}
      </h1>
      {error && (
        <p role="alert">
          {error}{' '}
          <Button onClick={() => setRefresh((value) => value + 1)}>
            Refresh list
          </Button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!staff && !loading && tenancies.length === 0 && (
        <p>No verified tenancy is available for a new request.</p>
      )}
      {!staff && tenancies.length > 0 && (
        <form className="space-y-3 rounded border p-4" onSubmit={submit}>
          <h2 className="text-lg font-semibold">Report an issue</h2>
          <label>
            Tenancy
            <select className={field} name="leaseId" required defaultValue="">
              <option value="" disabled>
                Select a tenancy
              </option>
              {tenancies.map((lease) => (
                <option key={lease.id} value={lease.id}>
                  {lease.unitReference} ({lease.reference})
                </option>
              ))}
            </select>
          </label>
          <label>
            Title
            <input
              className={field}
              name="title"
              required
              minLength={3}
              maxLength={150}
            />
          </label>
          <label>
            Category
            <select className={field} name="category" required>
              {categories.map((value) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Description
            <textarea
              className={field}
              name="description"
              required
              minLength={5}
              maxLength={4000}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Submit request
          </Button>
        </form>
      )}
      <section className="space-y-3" aria-label="Request list" aria-busy={loading}>
        {staff && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Status
              <select
                className={field}
                value={status}
                disabled={busy}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">All statuses</option>
                {statuses.map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </select>
            </label>
            {!readOnly && <div>
              <label>
                Property
                <select
                  className={field}
                  value={property}
                  disabled={busy || properties.loading || properties.error}
                  onChange={(event) => setProperty(event.target.value)}
                >
                  <option value="">{properties.loading ? 'Loading properties…' : 'All properties'}</option>
                  {properties.options.map(({ id, name, reference }) => (
                    <option key={id} value={id}>{name} ({reference})</option>
                  ))}
                </select>
              </label>
              {properties.error && <p className="text-sm" role="alert">
                Property options could not be loaded.{' '}
                <button type="button" className="underline" onClick={properties.retry}>Retry property lookup</button>
              </p>}
            </div>}
          </div>
        )}
        {loading ? (
          <p role="status">Loading requests…</p>
        ) : items.length === 0 ? (
          <p>No requests found.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Maintenance requests table">
            <table className="w-full min-w-[38rem] text-left text-sm">
              <caption className="sr-only">Maintenance requests. Dates and times are in EAT.</caption>
              <thead className="border-b bg-gray-50 text-gray-800">
                <tr>
                  <th scope="col" className={column}>Request</th>
                  {staff && <th scope="col" className={column}>Property</th>}
                  <th scope="col" className={column}>Category</th>
                  <th scope="col" className={column}>Priority</th>
                  <th scope="col" className={column}>Status</th>
                  <th scope="col" className={column}>Submitted (EAT)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map(row => <tr key={row.id} className="align-top">
                  <th scope="row" className={cell}>
                    <Button className="h-auto whitespace-normal px-0 text-left" variant="ghost" disabled={busy}
                      onClick={() => void execute(() => open(row.id))}>
                      {row.title}
                    </Button>
                  </th>
                  {staff && <td className={cell}>{row.property?.name ?? propertyNames.get(row.propertyId) ?? '—'}</td>}
                  <td className={cell + ' capitalize'}>{label(row.category)}</td>
                  <td className={cell + ' capitalize'}>{label(row.priority)}</td>
                  <td className={cell + ' capitalize'}>{label(row.status)}</td>
                  <td className={cell}>{row.createdAt ? <NairobiTime value={row.createdAt} /> : '—'}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        )}
        {cursor && !loading && (
          <Button
            disabled={busy}
            onClick={() =>
              void execute(async () => {
                const next = await apiClient.get<{
                  items: Item[];
                  nextCursor: string | null;
                }>(root + '/requests', { params: { ...query, cursor } });
                setItems((previous) => [...previous, ...next.data.items]);
                setCursor(next.data.nextCursor);
              })
            }
          >
            More requests
          </Button>
        )}
      </section>
      {item && (
        <section
          className="space-y-3 rounded border p-4"
          aria-label="Request details"
        >
          <h2 className="text-lg font-semibold">{item.title}</h2>
          <p className="whitespace-pre-wrap">{item.description}</p>
          {!!item.contractors?.length && (
            <section className="space-y-2" aria-label="Assigned contractor contacts">
              <h3 className="font-semibold">Call the assigned contractor</h3>
              <ul className="space-y-1">
                {item.contractors.map(({ displayName, phone }) => (
                  <li key={displayName + phone}>
                    {displayName} · <a className="underline" href={'tel:' + phone.replace(/[^+0-9]/g, '')}>{phone}</a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p>
            {label(item.status)} · {label(item.category)} ·{' '}
            {label(item.priority)} priority
          </p>
          {staff && (
            <p>
              {item.property?.name ?? propertyNames.get(item.propertyId) ?? 'Property details unavailable'}
              {item.unit && ' · Unit ' + item.unit.reference}
              {item.origin === 'INSPECTION' && ' · Inspection referral'}
            </p>
          )}
          {staff && !readOnly && hasPermission('work-order:convert') && item.status === 'READY_FOR_WORK_ORDER' && item.unitId && (
            <Link className="text-blue-700 underline" to={'/work-orders?requestId='+item.id+'&revision='+item.revision}>Create work order</Link>
          )}
          <h3 className="font-semibold">Status history</h3>
          {events.length > 0 && (
            <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Status history table">
              <table className="w-full min-w-[32rem] text-left text-sm">
                <thead className="border-b bg-gray-50 text-gray-800">
                  <tr>
                    <th scope="col" className={column}>Changed (EAT)</th>
                    <th scope="col" className={column}>Status</th>
                    {!readOnly && <th scope="col" className={column}>Tenant message</th>}
                    {staff && !readOnly && <th scope="col" className={column}>Internal reason</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {events.map(entry => <tr key={entry.revision} className="align-top">
                    <td className={cell}><NairobiTime value={entry.createdAt} /></td>
                    <td className={cell + ' capitalize'}>{label(entry.status)}</td>
                    {!readOnly && <td className={cell + ' whitespace-pre-wrap break-words'}>{entry.tenantMessage || '—'}</td>}
                    {staff && !readOnly && <td className={cell + ' whitespace-pre-wrap break-words'}>{entry.reason || '—'}</td>}
                  </tr>)}
                </tbody>
              </table>
            </div>
          )}
          {nextRevision !== null && (
            <Button
              disabled={busy}
              onClick={() =>
                void execute(() => loadHistory(item.id, nextRevision))
              }
            >
              More history
            </Button>
          )}
          {actions.length > 0 && (
            <form
              key={item.id + ':' + item.revision}
              className="space-y-3"
              onSubmit={transition}
            >
              <label>
                Action
                <select className={field} name="action">
                  {actions.map((action) => (
                    <option key={action} value={action}>
                      {action === 'ready'
                        ? 'Mark ready for work order'
                        : action}
                    </option>
                  ))}
                </select>
              </label>
              {actions.includes('review') && (
                <>
                  <label>
                    Category
                    <select
                      className={field}
                      name="category"
                      defaultValue={item.category}
                    >
                      {categories.map((value) => (
                        <option key={value} value={value}>
                          {label(value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select
                      className={field}
                      name="priority"
                      defaultValue={item.priority}
                    >
                      {priorities.map((value) => (
                        <option key={value} value={value}>
                          {label(value)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label>
                {staff
                  ? 'Internal staff reason (optional)'
                  : 'Cancellation reason'}
                <textarea
                  className={field}
                  name="reason"
                  maxLength={1000}
                  required={!staff}
                />
              </label>
              {actions.includes('reject') && (
                <label>
                  Tenant-facing rejection explanation (required for rejection)
                  <textarea
                    className={field}
                    name="tenantMessage"
                    maxLength={1000}
                  />
                </label>
              )}
              <Button type="submit" disabled={busy}>
                Apply action
              </Button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
