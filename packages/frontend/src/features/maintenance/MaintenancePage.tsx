import { Link } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';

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
  description: string;
  status: string;
  revision: number;
  category: string;
  priority: string;
  propertyId: string;
  unitId: string | null;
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

export function MaintenancePage({ staff = false, initialRecordId }: { staff?: boolean; initialRecordId?: string | null }) {
  const { hasPermission } = useAuth();
  const root = staff ? '/admin/maintenance' : '/tenant/maintenance';
  const canTriage = staff && hasPermission('maintenance:triage');
  const [items, setItems] = useState<Item[]>([]);
  const [tenancies, setTenancies] = useState<Tenancy[]>([]);
  const [item, setItem] = useState<Item | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [nextRevision, setNextRevision] = useState<number | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [property, setProperty] = useState('');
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
    if (staff && initialRecordId) void execute(() => open(initialRecordId));
  }, [staff, initialRecordId]);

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
        {staff ? 'Maintenance triage' : 'My maintenance requests'}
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
      <section className="space-y-3" aria-label="Request list">
        {staff && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Status
              <select
                className={field}
                value={status}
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
            <label>
              Property ID
              <input
                className={field}
                value={property}
                onChange={(event) => setProperty(event.target.value)}
              />
            </label>
          </div>
        )}
        {loading ? (
          <p role="status">Loading requests…</p>
        ) : items.length === 0 ? (
          <p>No requests found.</p>
        ) : (
          <ul className="divide-y rounded border">
            {items.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 p-3"
              >
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void execute(() => open(row.id))}
                >
                  {row.title}
                </Button>
                <span>{label(row.status)}</span>
              </li>
            ))}
          </ul>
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
          <p>
            {label(item.status)} · {label(item.category)} ·{' '}
            {label(item.priority)} priority
          </p>
          {staff && (
            <p>
              Property {item.propertyId}
              {item.unitId && ' · Unit ' + item.unitId}
              {item.origin === 'INSPECTION' && ' · Inspection referral'}
            </p>
          )}
          {staff && hasPermission('work-order:convert') && item.status === 'READY_FOR_WORK_ORDER' && item.unitId && (
            <Link className="text-blue-700 underline" to={'/work-orders?requestId='+item.id+'&revision='+item.revision}>Create work order</Link>
          )}
          <h3 className="font-semibold">Status history</h3>
          <ol className="list-inside list-disc">
            {events.map((entry) => (
              <li key={entry.revision}>
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString('en-KE', {
                    timeZone: 'Africa/Nairobi',
                  })}
                </time>
                {' — '}
                {label(entry.status)}
                {entry.tenantMessage && ' — ' + entry.tenantMessage}
                {staff && entry.reason && (
                  <p>Internal reason: {entry.reason}</p>
                )}
              </li>
            ))}
          </ol>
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
