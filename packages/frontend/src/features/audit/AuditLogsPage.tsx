import { useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { useAuth } from '@/features/auth/AuthContext';

type Event = {
  id: string;
  createdAt: string;
  action: string;
  entity: string;
  entityId: string | null;
  actorType: string;
  userId: string | null;
  actorName: string | null;
  actorRoles: string[];
  actorDetailsSource: 'EVENT' | 'CURRENT_PROFILE' | null;
  requestId: string;
  ipAddress: string | null;
  browserFamily: string | null;
  browserMajorVersion: number | null;
};

function formatRole(role: string): string {
  return role.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
}

const empty = { action: '', entity: '', requestId: '' };
const time = new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'medium' });

export function AuditLogsPage(): JSX.Element {
  const { hasRole, hasPermission } = useAuth();
  const authorized = hasRole('ADMIN') && hasPermission('audit:list');
  const [draft, setDraft] = useState(empty);
  const [filters, setFilters] = useState(empty);
  const [cursors, setCursors] = useState<string[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cursor = cursors[cursors.length - 1];

  useEffect(() => {
    if (!authorized) return;
    const abort = new AbortController();
    const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
    setLoading(true);
    setError('');
    setNext(null);
    void apiClient.get<{ rows: Event[]; nextCursor: string | null }>('/audit-logs', {
      params: { ...params, cursor }, signal: abort.signal,
    }).then(({ data }) => {
      if (abort.signal.aborted) return;
      setEvents(data.rows);
      setNext(data.nextCursor);
    }).catch((err: unknown) => {
      if (abort.signal.aborted) return;
      setEvents([]);
      setError(err instanceof Error ? err.message : 'Could not load audit events');
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [authorized, filters, cursor]);

  if (!authorized) return <Alert variant="danger">Administrator audit access is required.</Alert>;

  function apply(event: FormEvent): void {
    event.preventDefault();
    setFilters({ action: draft.action.trim(), entity: draft.entity.trim(), requestId: draft.requestId.trim() });
    setCursors([]);
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Audit Logs</h1>
      <form onSubmit={apply} className="flex flex-wrap items-end gap-3">
        {(['action', 'entity', 'requestId'] as const).map((key) => (
          <label key={key} className="block text-sm">
            {{ action: 'Action', entity: 'Entity', requestId: 'Request ID' }[key]}
            <input className="block rounded border p-2" value={draft[key]} maxLength={key === 'requestId' ? 128 : 100}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <Button type="submit">Filter events</Button>
        <Button type="button" onClick={() => { setDraft(empty); setFilters({ ...empty }); setCursors([]); }}>Clear</Button>
      </form>
      {error && <Alert variant="danger">{error}</Alert>}
      {loading ? <p role="status">Loading audit events…</p> : !error && (
        events.length === 0 ? <p>No audit events match these filters.</p> : (
          <div className="overflow-x-auto rounded border">
            <table className="w-full text-left text-sm">
              <thead><tr>{['Time (EAT)', 'Action', 'Entity', 'Actor', 'IP address', 'Browser', 'Request ID'].map((label) => (
                <th key={label} scope="col" className="p-3">{label}</th>
              ))}</tr></thead>
              <tbody>{events.map((event) => (
                <tr key={event.id} className="border-t align-top">
                  <td className="whitespace-nowrap p-3">{time.format(new Date(event.createdAt))}</td>
                  <td className="p-3">{event.action}</td>
                  <td className="p-3">{event.entity}{event.entityId && <div>{event.entityId}</div>}</td>
                  <td className="p-3">
                    <div className="font-medium">{event.actorName ?? formatRole(event.actorType)}</div>
                    {!!event.actorRoles?.length && <div>{event.actorRoles.map(formatRole).join(', ')}</div>}
                    {event.actorDetailsSource === 'CURRENT_PROFILE' && <div className="text-xs">Current profile</div>}
                    {event.userId && <div className="break-all text-xs">ID {event.userId}</div>}
                  </td>
                  <td className="whitespace-nowrap p-3">{event.ipAddress ?? 'Unavailable'}</td>
                  <td className="whitespace-nowrap p-3">
                    {event.browserFamily && event.browserMajorVersion != null
                      ? `${event.browserFamily} ${event.browserMajorVersion}`
                      : 'Unavailable'}
                  </td>
                  <td className="break-all p-3">{event.requestId}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      )}
      <div className="flex gap-2">
        <Button disabled={loading || !cursors.length} onClick={() => setCursors((stack) => stack.slice(0, -1))}>Previous</Button>
        <Button disabled={loading || !next} onClick={() => { if (next) setCursors((stack) => [...stack, next]); }}>Next</Button>
      </div>
    </section>
  );
}
